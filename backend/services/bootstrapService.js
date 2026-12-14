/**
 * Idempotent first-run / startup bootstrap.
 *
 * Guarantees that a fresh installation is usable without internet access:
 * system roles, an administrator account, company settings and a few starter
 * categories are created only when they are missing. Existing records are never
 * replaced or deleted.
 */
const Role = require('../models/Role');
const User = require('../models/User');
const Setting = require('../models/Setting');
const Category = require('../models/Category');
const { ALL_PERMISSIONS } = require('../utils/permissions');

const NEW_COMPANY_NAME = 'Inventory Management System';
const NEW_SLOGAN = 'Inventory, Sales & Stock Management';
const OLD_COMPANY_NAMES = new Set([
  'Brilliant Construction and Materials Ltd',
  'Brilliant Construction & Materials Ltd',
  'Brilliant Construction & Materials'
]);

const ROLE_DEFS = [
  {
    name: 'Super Admin',
    description: 'Full unrestricted access to the entire system.',
    permissions: ALL_PERMISSIONS,
    isSystem: true
  },
  {
    name: 'Admin',
    description: 'Delegated administrator: manages day-to-day operations and can create/manage non-super-admin users.',
    isSystem: true,
    permissions: [
      'dashboard.read',
      'products.create', 'products.read', 'products.update', 'products.delete',
      'categories.create', 'categories.read', 'categories.update', 'categories.delete',
      'stock.create', 'stock.read', 'stock.adjust',
      'suppliers.create', 'suppliers.read', 'suppliers.update', 'suppliers.delete',
      'customers.create', 'customers.read', 'customers.update', 'customers.delete',
      'sales.create', 'sales.read', 'sales.cancel', 'sales.delete',
      'orders.create', 'orders.read', 'orders.update', 'orders.cancel', 'orders.pay', 'orders.delete',
      'onDemand.create', 'onDemand.read', 'onDemand.cancel', 'onDemand.pay', 'onDemand.delete',
      'payments.create', 'payments.read',
      'loans.create', 'loans.read', 'loans.update', 'loans.cancel', 'loans.delete',
      'expenses.create', 'expenses.read', 'expenses.update', 'expenses.delete',
      'purchases.create', 'purchases.read', 'purchases.update', 'purchases.delete',
      'supplierDebts.read', 'supplierDebts.pay',
      'users.create', 'users.read', 'users.update',
      'roles.read',
      'reports.read', 'auditLogs.read', 'notifications.read',
      'financial.read', 'financial.export',
      'financial.invoices.create', 'financial.invoices.update',
      'financial.invoices.approve', 'financial.invoices.void',
      'financial.reconcile', 'financial.entries.manage'
    ]
  },
  {
    name: 'Manager',
    description: 'Manages operations, sales, stock, customers, loans, expenses, purchases and reports. Cannot manage admins or system settings.',
    isSystem: true,
    permissions: [
      'dashboard.read',
      'products.create', 'products.read', 'products.update', 'products.delete',
      'categories.create', 'categories.read', 'categories.update', 'categories.delete',
      'stock.create', 'stock.read', 'stock.adjust',
      'suppliers.create', 'suppliers.read', 'suppliers.update', 'suppliers.delete',
      'customers.create', 'customers.read', 'customers.update', 'customers.delete',
      'sales.create', 'sales.read', 'sales.cancel', 'sales.delete',
      'orders.create', 'orders.read', 'orders.update', 'orders.cancel', 'orders.pay', 'orders.delete',
      'onDemand.create', 'onDemand.read', 'onDemand.cancel', 'onDemand.pay', 'onDemand.delete',
      'payments.create', 'payments.read',
      'loans.create', 'loans.read', 'loans.update', 'loans.cancel', 'loans.delete',
      'expenses.create', 'expenses.read', 'expenses.update', 'expenses.delete',
      'purchases.create', 'purchases.read', 'purchases.update', 'purchases.delete',
      'supplierDebts.read', 'supplierDebts.pay',
      'reports.read', 'notifications.read',
      'financial.read', 'financial.export',
      'financial.invoices.create', 'financial.invoices.update',
      'financial.invoices.approve', 'financial.invoices.void',
      'financial.reconcile', 'financial.entries.manage'
    ]
  },
  {
    name: 'Storekeeper',
    description: 'Receives stock, views inventory, performs authorized adjustments, records purchases.',
    isSystem: true,
    permissions: [
      'dashboard.read',
      'products.create', 'products.read', 'products.update',
      'categories.read',
      'stock.create', 'stock.read', 'stock.adjust',
      'suppliers.create', 'suppliers.read', 'suppliers.update',
      'purchases.create', 'purchases.read', 'purchases.update',
      'notifications.read',
      'financial.read', 'financial.export',
      'financial.invoices.create', 'financial.invoices.update'
    ]
  },
  {
    name: 'Staff',
    description: 'General staff: views products and stock, creates sales/orders and records basic transactions.',
    isSystem: true,
    permissions: [
      'dashboard.read',
      'products.read',
      'categories.read',
      'stock.read',
      'suppliers.read',
      'customers.create', 'customers.read', 'customers.update',
      'sales.create', 'sales.read',
      'orders.create', 'orders.read', 'orders.pay',
      'onDemand.create', 'onDemand.read',
      'payments.create', 'payments.read',
      'expenses.create', 'expenses.read',
      'loans.read',
      'notifications.read',
      'financial.read', 'financial.export'
    ]
  },
  {
    name: 'Cashier',
    description: 'Creates sales, records payments, manages customers, records expenses.',
    isSystem: true,
    permissions: [
      'dashboard.read',
      'products.read',
      'categories.read',
      'customers.create', 'customers.read', 'customers.update',
      'sales.create', 'sales.read',
      'orders.create', 'orders.read', 'orders.pay',
      'onDemand.create', 'onDemand.read',
      'payments.create', 'payments.read',
      'expenses.create', 'expenses.read',
      'loans.read',
      'notifications.read',
      'financial.read', 'financial.export',
      'financial.invoices.create', 'financial.invoices.update'
    ]
  }
];

const STARTER_CATEGORIES = ['General', 'Electronics', 'Hardware', 'Office Supplies', 'Consumables'];

const ensureRoles = async () => {
  const roles = {};
  for (const def of ROLE_DEFS) {
    let role = await Role.findOne({ name: def.name });
    if (!role) {
      role = await Role.create(def);
    } else if (def.isSystem) {
      // Keep system permissions current without touching custom roles.
      role.description = def.description;
      role.permissions = def.permissions;
      role.isSystem = true;
      await role.save();
    }
    roles[def.name] = role;
  }
  return roles;
};

const ensureAdmin = async (roles) => {
  const userCount = await User.countDocuments({});
  if (userCount > 0) return null;

  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEFAULT_ADMIN !== '1') {
    console.warn('[bootstrap] No users found. Create the first Super Admin manually before logging in.');
    console.warn('[bootstrap] Temporarily set ALLOW_DEFAULT_ADMIN=1 only for an initial local setup, then change the password immediately.');
    return null;
  }

  const admin = await User.create({
    fullName: 'System Administrator',
    username: 'admin',
    email: 'admin@inventory.local',
    phone: '',
    password: 'Admin@2026',
    role: roles['Super Admin']._id
  });
  console.log('[bootstrap] Created default administrator -> username: admin | password: Admin@2026');
  return admin;
};

const ensureBranding = async () => {
  const settings = await Setting.getSettings();
  let changed = false;

  if (OLD_COMPANY_NAMES.has(settings.companyName)) {
    settings.companyName = NEW_COMPANY_NAME;
    changed = true;
  }
  if (!settings.companyName || settings.companyName === 'Inventory Management System') {
    // New installations use the new identity; custom names are never overwritten.
    if (!settings.companyName) {
      settings.companyName = NEW_COMPANY_NAME;
      changed = true;
    }
  }
  if (settings.slogan === 'Quality Plumbing & Water Solutions' || !settings.slogan) {
    settings.slogan = NEW_SLOGAN;
    changed = true;
  }
  if (settings.email === 'info@brilliantconstruction.rw') {
    settings.email = 'info@inventory.local';
    changed = true;
  }
  if (settings.phone === '+250 700 000 000') {
    settings.phone = '';
    changed = true;
  }
  if (!settings.logoUrl) {
    settings.logoUrl = '/logo.png';
    changed = true;
  }
  if (changed) await settings.save();
  return settings;
};

const ensureCategories = async () => {
  const count = await Category.countDocuments({});
  if (count > 0) return;
  for (const name of STARTER_CATEGORIES) {
    await Category.create({ name });
  }
  console.log(`[bootstrap] Seeded ${STARTER_CATEGORIES.length} starter categories.`);
};

const ensureFinancialDefaults = async () => {
  // Starter VAT categories and the singleton financial settings record. Tax
  // rates are intentionally not created: an administrator must configure them.
  const { ensureFinancialDefaults: ensure } = require('./financialSettingsService');
  await ensure();
};

const bootstrapDatabase = async () => {
  const roles = await ensureRoles();
  await ensureAdmin(roles);
  await ensureBranding();
  await ensureCategories();
  await ensureFinancialDefaults();
};

module.exports = {
  bootstrapDatabase,
  ensureRoles,
  ensureBranding,
  NEW_COMPANY_NAME,
  NEW_SLOGAN
};
