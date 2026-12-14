/**
 * JSON backup engine (offline, file-based).
 *
 * Backups are stored in the persistent application data directory, never in a
 * temporary/build folder. Files are written atomically and old backups are
 * pruned automatically so the disk cannot fill up indefinitely.
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const { BACKUP_DIR, ensureDirs } = require('../config/paths');

const FILE_RE = /^(?:bcml|ims)-backup-\d{4}-\d{2}-\d{2}-\d{6}\.json$/;
const APP_LABEL = 'Inventory Management System';

// Collections that are always part of a backup, in restore-safe order.
const COLLECTION_ORDER = [
  'Setting', 'Role', 'User', 'Counter', 'Category', 'Supplier', 'Customer',
  'Product', 'StockTransaction', 'Order', 'Sale', 'Payment', 'Loan',
  'Notification', 'AuditLog', 'Expense', 'Purchase', 'SupplierPayment',
  'OnDemand'
];

const ensureDir = () => {
  ensureDirs();
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
};

const stampFor = (date) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const safeBackupPath = (name) => {
  if (!FILE_RE.test(name)) throw new Error('Invalid backup file name.');
  const full = path.join(BACKUP_DIR, path.basename(name));
  if (!full.startsWith(BACKUP_DIR) || !fs.existsSync(full)) throw new Error('Backup file not found.');
  return full;
};

const orderedModelNames = () => {
  const names = mongoose.modelNames();
  return [
    ...COLLECTION_ORDER.filter((name) => names.includes(name)),
    ...names.filter((name) => !COLLECTION_ORDER.includes(name))
  ];
};

/**
 * Creates a full JSON backup. Returns { fileName, sizeKb, counts, createdAt }.
 */
const createBackup = async ({ createdBy = 'System', reason = 'manual' } = {}) => {
  ensureDir();
  const now = new Date();
  const fileName = `ims-backup-${stampFor(now)}.json`;
  const modelNames = orderedModelNames();
  const data = {};
  const counts = {};

  for (const name of modelNames) {
    const query = mongoose.model(name).find({});
    // Include private fields (e.g. hashed passwords) so credentials survive a restore.
    if (name === 'User') query.select('+password');
    const docs = await query.lean();
    data[name] = docs;
    counts[name] = docs.length;
  }

  const payload = {
    meta: {
      app: `${APP_LABEL} — offline backup`,
      reason,
      createdAt: now.toISOString(),
      createdBy,
      counts
    },
    data
  };

  const full = path.join(BACKUP_DIR, fileName);
  const temp = `${full}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(payload), 'utf8');
  fs.renameSync(temp, full);

  const sizeKb = Math.max(1, Math.round(fs.statSync(full).size / 1024));
  return { fileName, sizeKb, counts, createdAt: now, reason };
};

const listBackups = () => {
  ensureDir();
  return fs.readdirSync(BACKUP_DIR)
    .filter((file) => FILE_RE.test(file))
    .map((file) => {
      const stat = fs.statSync(path.join(BACKUP_DIR, file));
      return { fileName: file, sizeKb: Math.max(1, Math.round(stat.size / 1024)), createdAt: stat.mtime };
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

const pruneBackups = (keep = Number(process.env.IMS_BACKUP_RETENTION) || 30) => {
  const files = listBackups();
  const excess = files.slice(Math.max(1, keep));
  for (const file of excess) {
    try {
      fs.unlinkSync(path.join(BACKUP_DIR, file.fileName));
    } catch {
      /* keep going */
    }
  }
  return excess.length;
};

const latestBackupAgeMs = () => {
  const [latest] = listBackups();
  if (!latest) return Number.POSITIVE_INFINITY;
  return Date.now() - new Date(latest.createdAt).getTime();
};

/**
 * Creates at most one automatic backup per 24 hours once the database contains
 * meaningful data. Safe to call on every startup.
 */
const createAutomaticBackupIfDue = async () => {
  if (mongoose.connection.readyState !== 1) return null;
  if (mongoose.modelNames().length === 0) return null;
  if (latestBackupAgeMs() < 24 * 60 * 60 * 1000) return null;

  // Do not create empty backups on a brand-new installation.
  const [settings, users] = await Promise.all([
    mongoose.model('Setting') ? mongoose.model('Setting').countDocuments({}) : 0,
    mongoose.model('User') ? mongoose.model('User').countDocuments({}) : 0
  ]);
  if (!settings && !users) return null;

  const result = await createBackup({ createdBy: 'Automatic', reason: 'automatic-daily' });
  pruneBackups();
  console.log(`[backup] Automatic backup created: ${result.fileName} (${result.sizeKb} KB).`);
  return result;
};

module.exports = {
  FILE_RE,
  APP_LABEL,
  COLLECTION_ORDER,
  createBackup,
  listBackups,
  pruneBackups,
  latestBackupAgeMs,
  createAutomaticBackupIfDue,
  safeBackupPath,
  ensureDir
};
