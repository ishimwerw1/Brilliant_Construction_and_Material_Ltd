/**
 * Startup configuration validation.
 *
 * Ensures the backend cannot silently start in offline/local mode or with
 * placeholder credentials. All errors are safe to display/log: secret values
 * are never included.
 */
const EXPECTED_ATLAS_HOST = 'inventorymanagement.9aaxjoy.mongodb.net';
const EXPECTED_DB_NAME = 'inventory_management_system';
const EXPECTED_ATLAS_USER = 'ishimwerda_db_user';
const PASSWORD_PLACEHOLDER_RE = /^(<.*>|\{.*\}|REPLACE_|YOUR_|PLACEHOLDER|EXAMPLE|change-me)/i;

const placeholderFields = () => {
  const fields = [];
  const uri = String(process.env.MONGODB_URI || '').trim();
  const jwt = String(process.env.JWT_SECRET || '').trim();

  if (!uri) fields.push('MONGODB_URI');
  if (/mongodb\+srv:\/\/([^:@/]*):([^@/]*)@/.test(uri)) {
    const match = uri.match(/mongodb\+srv:\/\/([^:@/]*):([^@/]*)@/);
    const username = decodeURIComponent(match[1]);
    const password = decodeURIComponent(match[2]);
    if (PASSWORD_PLACEHOLDER_RE.test(password)) fields.push('Atlas password in MONGODB_URI');
    if (username !== EXPECTED_ATLAS_USER) {
      fields.push(`Atlas username in MONGODB_URI (expected "${EXPECTED_ATLAS_USER}")`);
    }
  } else if (uri) {
    fields.push('MONGODB_URI username/password format');
  }

  if (!jwt || jwt.length < 32 || /^<.*>$/.test(jwt) || /replace|placeholder|change-me/i.test(jwt)) {
    fields.push('JWT_SECRET');
  }

  return fields;
};

const parseAndValidateUri = () => {
  const uri = String(process.env.MONGODB_URI || '').trim();
  if (!uri) {
    throw new Error('MONGODB_URI is missing. Set the MongoDB Atlas connection string in backend/.env.');
  }

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('MONGODB_URI is not a valid connection string.');
  }

  if (parsed.protocol !== 'mongodb+srv:') {
    throw new Error('MONGODB_URI must use mongodb+srv:// for MongoDB Atlas.');
  }
  if (parsed.hostname.toLowerCase() !== EXPECTED_ATLAS_HOST) {
    throw new Error(`MONGODB_URI must use the configured Atlas cluster host: ${EXPECTED_ATLAS_HOST}.`);
  }
  if (parsed.pathname.replace(/^\//, '') !== EXPECTED_DB_NAME) {
    throw new Error(`MONGODB_URI database name must be ${EXPECTED_DB_NAME}.`);
  }
  const username = decodeURIComponent(parsed.username);
  if (!username || username !== EXPECTED_ATLAS_USER) {
    throw new Error(`MONGODB_URI username must be ${EXPECTED_ATLAS_USER}. Verify the Atlas database user.`);
  }
  if (!parsed.password || PASSWORD_PLACEHOLDER_RE.test(decodeURIComponent(parsed.password))) {
    throw new Error('Atlas database password is missing or is still a placeholder. Enter the correct password in backend/.env.');
  }

  return { uri, parsed, username, database: parsed.pathname.replace(/^\//, '') };
};

/** Call after config/env.js and before any database connection or HTTP listen. */
const validateStartupConfig = () => {
  const missing = placeholderFields();
  if (missing.length) {
    throw new Error('Invalid backend configuration: ' + missing.join(', ') + '. Update backend/.env or the hosting environment variables.');
  }

  parseAndValidateUri();

  if (String(process.env.JWT_EXPIRES_IN || '') !== '8h') {
    process.env.JWT_EXPIRES_IN = '8h';
  }

  return {
    atlasConfigured: true,
    localMongoDisabled: true,
    host: process.env.HOST || '127.0.0.1',
    port: process.env.PORT || '5000'
  };
};

module.exports = { validateStartupConfig, parseAndValidateUri, EXPECTED_ATLAS_USER };
