/**
 * Runtime configuration.
 *
 * Loads an optional backend/.env (never committed) and fills in safe defaults.
 * MongoDB Atlas is mandatory; local/offline database mode is not used by the
 * backend server.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { SHUTDOWN_TOKEN_FILE, ensureDirs } = require('./paths');

// Load .env from the repository root and backend folder regardless of the
// current working directory. Real process/hosting environment variables take
// precedence over local .env files (never override injected PORT/URI/secret).
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

ensureDirs();

const readOrCreateSecret = (file, bytes = 48) => {
  try {
    if (fs.existsSync(file)) {
      const existing = fs.readFileSync(file, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch {
    /* fall through and recreate */
  }
  const secret = crypto.randomBytes(bytes).toString('hex');
  fs.writeFileSync(file, secret, { encoding: 'utf8', mode: 0o600 });
  return secret;
};

process.env.APP_NAME = process.env.APP_NAME || 'Inventory Management System';
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

// Do not auto-generate JWT secrets for online mode. Missing/insecure secrets are
// validated by config/validateConfig.js before the server starts.
if (!process.env.JWT_EXPIRES_IN) process.env.JWT_EXPIRES_IN = '8h';

if (!process.env.PORT) process.env.PORT = '5000';
if (!process.env.HOST) process.env.HOST = '127.0.0.1';

if (!process.env.MONGODB_DB_NAME) process.env.MONGODB_DB_NAME = 'inventory_management_system';
if (!process.env.MONGODB_LOCAL_PORT) process.env.MONGODB_LOCAL_PORT = '27018';
if (!process.env.MONGODB_REPLICA_SET) process.env.MONGODB_REPLICA_SET = 'ims-rs0';

// Secret used by the local Stop script to request a clean shutdown.
process.env.SHUTDOWN_TOKEN = process.env.SHUTDOWN_TOKEN || readOrCreateSecret(SHUTDOWN_TOKEN_FILE, 24);

if (!process.env.CLIENT_URL) {
  process.env.CLIENT_URL = process.env.NODE_ENV === 'production'
    ? ''
    : 'http://127.0.0.1:5000,http://localhost:5000,http://127.0.0.1:5173,http://localhost:5173';
}

// Online hosting: Railway/Render/Fly assign PORT dynamically. HOST defaults to
// 0.0.0.0 in production so the container accepts external traffic.
if (process.env.NODE_ENV === 'production') {
  if (!process.env.HOST) process.env.HOST = '0.0.0.0';
  if (!process.env.PORT) process.env.PORT = '10000';
}

module.exports = {
  APP_NAME: process.env.APP_NAME,
  DATA_DIR: require('./paths').DATA_DIR
};
