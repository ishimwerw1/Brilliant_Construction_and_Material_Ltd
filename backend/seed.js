/**
 * Seeds / repairs the database with:
 *  - System roles (Super Admin, Manager, Storekeeper, Cashier)
 *  - Default administrator account (only when no users exist)
 *  - Company settings with the Inventory Management System identity
 *  - Starter categories (only when no categories exist)
 *
 * Usage: node seed.js
 * Safe to run repeatedly: existing records are never deleted or overwritten.
 */
require('./config/env');
const mongoose = require('mongoose');
const { connectDB } = require('./config/db');
const { bootstrapDatabase } = require('./services/bootstrapService');

const seed = async () => {
  await connectDB();
  await bootstrapDatabase();
  console.log('\nSeed complete. The application is ready to use offline.');
  await mongoose.disconnect();
  process.exit(0);
};

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
