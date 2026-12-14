/**
 * Central, persistent application paths.
 *
 * IMPORTANT: application data must never live in a temporary/build directory.
 * By default everything is stored in the current Windows user's AppData folder:
 *   %APPDATA%\Inventory Management System\
 *
 * Set IMS_DATA_DIR to use a different persistent location (for example a
 * portable installation on a USB drive or a dedicated server folder).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_DIR_NAME = 'Inventory Management System';

const resolveDataDir = () => {
  const custom = (process.env.IMS_DATA_DIR || process.env.DATA_DIR || '').trim();
  if (custom) return path.resolve(custom);

  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, APP_DIR_NAME);
  }

  return path.join(os.homedir(), '.inventory-management-system');
};

const DATA_DIR = resolveDataDir();
const DB_DIR = path.join(DATA_DIR, 'db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const LOG_DIR = path.join(DATA_DIR, 'logs');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const SECRET_FILE = path.join(DATA_DIR, 'jwt-secret');
const SHUTDOWN_TOKEN_FILE = path.join(DATA_DIR, 'shutdown-token');
const PID_FILE = path.join(DATA_DIR, 'server.pid');
const MONGO_LOG = path.join(LOG_DIR, 'mongod.log');

const ensureDirs = () => {
  for (const dir of [DATA_DIR, DB_DIR, BACKUP_DIR, LOG_DIR, UPLOAD_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
};

module.exports = {
  APP_DIR_NAME,
  DATA_DIR,
  DB_DIR,
  BACKUP_DIR,
  LOG_DIR,
  UPLOAD_DIR,
  SECRET_FILE,
  SHUTDOWN_TOKEN_FILE,
  PID_FILE,
  MONGO_LOG,
  ensureDirs
};
