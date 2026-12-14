/**
 * Local MongoDB runtime manager.
 *
 * The application ships with (or locates) a real mongod binary and starts it on
 * 127.0.0.1 with a persistent data directory. The local instance runs as a
 * single-node replica set so that all existing Mongoose transaction code keeps
 * working exactly as it did on MongoDB Atlas.
 *
 * No MongoDB Atlas connection, internet access or separately installed database
 * service is required at runtime.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');

const { DB_DIR, LOG_DIR, MONGO_LOG, ensureDirs } = require('./paths');

const LOCAL_HOST = '127.0.0.1';
const port = Number(process.env.MONGODB_LOCAL_PORT) || 27018;
const replicaSet = process.env.MONGODB_REPLICA_SET || 'ims-rs0';
const dbName = process.env.MONGODB_DB_NAME || 'inventory_management_system';

const directUri = `mongodb://${LOCAL_HOST}:${port}/?directConnection=true`;
const localUri = `mongodb://${LOCAL_HOST}:${port}/${dbName}?replicaSet=${replicaSet}`;

let managedChild = null;
let startedByThisProcess = false;

const externalUri = () => (process.env.MONGODB_URI || '').trim();
const isUsingLocalMongo = () => !externalUri();
const connectionUri = () => externalUri() || localUri;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const canPing = async (uri, timeoutMs = 1500) => {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: timeoutMs,
    connectTimeoutMS: timeoutMs,
    socketTimeoutMS: timeoutMs
  });
  try {
    await client.connect();
    await client.db('admin').command({ ping: 1 });
    return true;
  } catch {
    return false;
  } finally {
    await client.close().catch(() => {});
  }
};

const findMongodBinary = () => {
  const candidates = [];
  if (process.env.MONGOD_BINARY) candidates.push(process.env.MONGOD_BINARY);

  const exe = process.platform === 'win32' ? 'mongod.exe' : 'mongod';
  candidates.push(path.join(__dirname, '..', 'vendor', 'mongodb', exe));

  if (process.platform === 'win32') {
    const roots = [
      'C:\\Program Files\\MongoDB\\Server',
      'C:\\Program Files (x86)\\MongoDB\\Server'
    ];
    for (const root of roots) {
      try {
        for (const version of fs.readdirSync(root).sort().reverse()) {
          candidates.push(path.join(root, version, 'bin', 'mongod.exe'));
        }
      } catch {
        /* not installed there */
      }
    }
  } else {
    candidates.push('/usr/local/bin/mongod', '/usr/bin/mongod', '/opt/homebrew/bin/mongod');
  }

  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || null;
};

const logTail = (maxLines = 15) => {
  try {
    const content = fs.readFileSync(MONGO_LOG, 'utf8');
    return content.trim().split(/\r?\n/).slice(-maxLines).join('\n');
  } catch {
    return '(no mongod log available)';
  }
};

const startProcess = async () => {
  ensureDirs();
  const binary = findMongodBinary();
  if (!binary) {
    throw new Error(
      'Local MongoDB engine was not found. Place mongod.exe in backend/vendor/mongodb/ ' +
      'or set MONGOD_BINARY to its full path.'
    );
  }

  console.log(`[database] Starting local MongoDB engine (${binary})...`);

  managedChild = spawn(binary, [
    '--dbpath', DB_DIR,
    '--port', String(port),
    '--bind_ip', LOCAL_HOST,
    '--replSet', replicaSet,
    '--wiredTigerCacheSizeGB', '0.5',
    '--logpath', MONGO_LOG,
    '--logappend',
    '--quiet'
  ], {
    windowsHide: true,
    stdio: 'ignore',
    detached: false
  });

  startedByThisProcess = true;

  managedChild.once('error', (err) => {
    console.error('[database] Failed to launch local MongoDB:', err.message);
  });
  managedChild.once('exit', (code, signal) => {
    if (startedByThisProcess && code !== 0 && code !== null) {
      console.error(`[database] Local MongoDB stopped unexpectedly (code ${code}, signal ${signal || 'none'}).`);
    }
    managedChild = null;
  });

  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (managedChild && managedChild.exitCode !== null) {
      throw new Error(`Local MongoDB failed to start.\n${logTail()}`);
    }
    if (await canPing(directUri, 800)) return;
    await sleep(500);
  }

  throw new Error(`Local MongoDB did not become ready in time.\n${logTail()}`);
};

const ensureReplicaSet = async () => {
  const client = new MongoClient(directUri, { serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000 });
  try {
    await client.connect();
    const admin = client.db('admin');
    const hello = await admin.command({ hello: 1 });

    if (!hello.setName) {
      try {
        await admin.command({
          replSetInitiate: {
            _id: replicaSet,
            members: [{ _id: 0, host: `${LOCAL_HOST}:${port}` }]
          }
        });
        console.log('[database] Initialized local replica set for safe transactions.');
      } catch (err) {
        if (err.code !== 23 && err.codeName !== 'AlreadyInitialized') throw err;
      }
    }
  } finally {
    await client.close().catch(() => {});
  }

  // Wait until this node is the writable primary (usually < 2 seconds).
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const check = new MongoClient(directUri, { serverSelectionTimeoutMS: 1500, connectTimeoutMS: 1500 });
    try {
      await check.connect();
      const hello = await check.db('admin').command({ hello: 1 });
      if (hello.isWritablePrimary) return;
    } catch {
      /* still electing */
    } finally {
      await check.close().catch(() => {});
    }
    await sleep(500);
  }
  throw new Error('Local MongoDB replica set did not elect a primary.');
};

/**
 * Guarantees that a usable MongoDB is available and returns its connection URI.
 * If MONGODB_URI is set explicitly (for example an existing Atlas URI during a
 * migration), it is used as-is and no local process is started.
 */
const ensureLocalMongo = async () => {
  if (externalUri()) {
    console.log('[database] Using MONGODB_URI from environment (external server).');
    return { uri: externalUri(), local: false };
  }

  if (await canPing(directUri)) {
    // Reuse an already-running local engine (for example after a restart) so we
    // never launch duplicate database processes.
    await ensureReplicaSet();
    console.log('[database] Reusing already-running local MongoDB engine.');
    return { uri: localUri, local: true };
  }

  await startProcess();
  await ensureReplicaSet();
  console.log(`[database] Local MongoDB ready at ${LOCAL_HOST}:${port} (persistent data: ${DB_DIR}).`);
  return { uri: localUri, local: true };
};

/** Cleanly shuts down the local MongoDB engine that this process started. */
const stopLocalMongo = async () => {
  if (!startedByThisProcess) return;
  startedByThisProcess = false;

  const client = new MongoClient(directUri, { serverSelectionTimeoutMS: 2000, connectTimeoutMS: 2000 });
  try {
    await client.connect();
    await client.db('admin').command({ shutdown: 1, force: true }).catch(() => {});
  } catch {
    /* server is shutting down */
  } finally {
    await client.close().catch(() => {});
  }

  await sleep(1000);
  if (managedChild && managedChild.exitCode === null) {
    managedChild.kill();
  }
  managedChild = null;
};

module.exports = {
  ensureLocalMongo,
  stopLocalMongo,
  connectionUri,
  isUsingLocalMongo,
  findMongodBinary,
  localUri,
  directUri,
  port,
  replicaSet,
  dbName
};
