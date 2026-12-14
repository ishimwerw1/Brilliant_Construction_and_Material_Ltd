/**
 * Reset business data — keeps ONLY system essentials.
 *
 * Deletes: all users except the main admin, products, suppliers, customers,
 *          sales, payments, loans, orders, stock transactions, notifications,
 *          audit logs, purchases, expenses, supplier payments and on-demand
 *          sales, plus number sequences (counters).
 * Keeps:   roles, company settings, main admin account, categories.
 *
 * SAFETY: this script creates a full backup before deleting anything and
 * refuses to run unless CONFIRM_RESET=YES is set.
 *
 * Run:  set CONFIRM_RESET=YES && node reset-business-data.js
 */
require('./config/env');
const mongoose = require('mongoose');
const { connectDB } = require('./config/db');
const { stopLocalMongo } = require('./config/localMongo');
const backupService = require('./services/backupService');

const KEEP_ADMIN_USERNAME = 'admin';

(async () => {
  if (process.env.CONFIRM_RESET !== 'YES') {
    console.error('Refusing to delete business data.');
    console.error('Run with CONFIRM_RESET=YES to confirm (a full backup is created automatically).');
    process.exit(1);
  }

  await connectDB();
  const db = mongoose.connection.db;
  console.log('Connected. Creating a safety backup...\n');
  const backup = await backupService.createBackup({ createdBy: 'reset-business-data', reason: 'pre-reset' });
  console.log(`Safety backup: ${backup.fileName}\n`);

  const results = {};

  // Users: keep only the primary admin account
  const usersCol = db.collection('users');
  const admins = await usersCol.find({ username: KEEP_ADMIN_USERNAME }).toArray();
  if (!admins.length) {
    console.error(`ABORT: no user found with username "${KEEP_ADMIN_USERNAME}". Nothing deleted.`);
    await mongoose.disconnect();
    await stopLocalMongo();
    process.exit(1);
  }
  const res = await usersCol.deleteMany({ username: { $ne: KEEP_ADMIN_USERNAME } });
  results['users (kept only admin)'] = res.deletedCount;

  // All business collections: full wipe
  for (const col of [
    'products', 'suppliers', 'customers', 'sales', 'payments', 'loans',
    'orders', 'stocktransactions', 'notifications', 'auditlogs', 'purchases',
    'expenses', 'supplierpayments', 'ondemands'
  ]) {
    const r = await db.collection(col).deleteMany({});
    if (r.deletedCount) results[col] = r.deletedCount;
  }

  // Reset document numbering so invoices start again at INV-00001
  const c = await db.collection('counters').deleteMany({});
  results['counters (numbering reset)'] = c.deletedCount;

  console.log('Deleted:');
  for (const [k, v] of Object.entries(results)) console.log(`  - ${k}: ${v}`);

  console.log('\nKept:');
  console.log(`  - users: ${await usersCol.countDocuments()} (admin only)`);
  for (const col of ['roles', 'settings', 'categories']) {
    console.log(`  - ${col}: ${await db.collection(col).countDocuments()}`);
  }

  console.log('\nDone. The database now contains only system essentials.');
  await mongoose.disconnect();
  await stopLocalMongo();
})().catch(async (e) => {
  console.error('FAILED:', e.message);
  await stopLocalMongo().catch(() => {});
  process.exit(1);
});
