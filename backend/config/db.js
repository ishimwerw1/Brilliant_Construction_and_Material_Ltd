const mongoose = require('mongoose');

require('./env');
const { connectionUri } = require('./localMongo');
const { parseAndValidateUri } = require('./validateConfig');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

/** Returns true when the configured URI points at a localhost/private offline server. */
const isLocalUri = (uri) => {
  try {
    const parsed = new URL(String(uri || ''));
    return ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(parsed.hostname);
  } catch {
    return /@(localhost|127\.0\.0\.1|0\.0\.0\.0|\[?::1\]?)(?::|\/|\?|$)/i.test(String(uri || ''));
  }
};

const redactUri = (uri) => {
  try {
    const parsed = new URL(String(uri || ''));
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return '(invalid URI)';
  }
};

const validateConfiguredUri = (uri) => {
  if (!uri) return;
  if (!/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new Error('MONGODB_URI must be a mongodb:// or mongodb+srv:// connection string.');
  }
  if (IS_PRODUCTION && isLocalUri(uri) && process.env.ALLOW_LOCAL_DB_IN_PRODUCTION !== '1') {
    throw new Error(
      'Production must use MongoDB Atlas. MONGODB_URI points to a local/private address. ' +
      'Do not use the bundled local MongoDB as the production database.'
    );
  }
};

let eventHandlersRegistered = false;

const registerConnectionHandlers = () => {
  if (eventHandlersRegistered) return;
  eventHandlersRegistered = true;

  mongoose.connection.on('error', (err) => {
    // Never log the URI or any credentials; driver errors can contain host details.
    console.error('[database] Runtime error:', (err && err.message ? err.message : String(err)).slice(0, 300));
  });
  mongoose.connection.on('disconnected', () => {
    console.warn('[database] Disconnected from database. Mongoose will retry automatically.');
  });
  mongoose.connection.on('reconnected', () => {
    console.log('[database] Reconnected to database.');
  });
};

/**
 * Connects Mongoose to MongoDB Atlas.
 *
 * MONGODB_URI is mandatory and validated before connecting. There is no silent
 * fallback to a bundled/local MongoDB engine when Atlas is selected or fails.
 */
const connectDB = async () => {
  if (mongoose.connection.readyState === 1) return mongoose.connection;

  // Atlas is mandatory. This call also refuses placeholders and disabled local mode
  // before ensureLocalMongo is reached, so bundled mongod.exe is never started.
  const { uri } = parseAndValidateUri();
  validateConfiguredUri(uri);

  mongoose.set('strictQuery', true);

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: Number(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS) || 15000,
      maxPoolSize: Number(process.env.MONGODB_MAX_POOL_SIZE) || 20,
      minPoolSize: Number(process.env.MONGODB_MIN_POOL_SIZE) || 0,
      retryWrites: true
      // The MongoDB driver reconnects automatically after a dropped connection.
    });
    registerConnectionHandlers();
    console.log(`[database] Connected to MongoDB Atlas: ${mongoose.connection.host}/${mongoose.connection.name}`);
  } catch (err) {
    const message = String((err && err.message) || err);
    if (/tlsv1 alert|ssl handshake|self signed|certificate/i.test(message)) {
      console.error(
        '\n[DATABASE TLS ERROR] The configured MongoDB server rejected the connection (SSL/TLS alert).\n' +
        'Verify MONGODB_URI is correct, the Atlas network access allows this server, and the server time is accurate.\n' +
        `Configured target: ${redactUri(uri)}\n`
      );
    } else {
      console.error(`[database] Connection failed (${redactUri(uri)}): ${message.slice(0, 300)}`);
    }
    throw err;
  }

  return mongoose.connection;
};

const disconnectDB = async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
};

module.exports = { connectDB, disconnectDB, connectionUri, isLocalUri, redactUri };
