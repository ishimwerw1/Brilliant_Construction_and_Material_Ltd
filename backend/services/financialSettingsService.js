const TaxCategory = require('../models/TaxCategory');
const TaxRate = require('../models/TaxRate');
const FinancialSettings = require('../models/FinancialSettings');

/**
 * Starter VAT categories only. No tax rate is created here on purpose: the
 * applicable Rwandan VAT rate depends on the business's registration and the
 * effective legislation, so the administrator must configure it explicitly.
 */
const STARTER_CATEGORIES = [
  { name: 'Standard', code: 'STANDARD', description: 'Standard rated supplies', isDefault: true, isSystem: true },
  { name: 'Zero-Rated', code: 'ZERO', description: 'Zero-rated supplies', isSystem: true },
  { name: 'Exempt', code: 'EXEMPT', description: 'Exempt supplies', isSystem: true }
];

const ensureFinancialDefaults = async () => {
  for (const def of STARTER_CATEGORIES) {
    await TaxCategory.updateOne(
      { code: def.code },
      { $setOnInsert: def },
      { upsert: true }
    );
  }
  await FinancialSettings.getSettings();
};

const getSettings = () => FinancialSettings.getSettings();

const getSafeSettings = async () => {
  const settings = await FinancialSettings.getSettings();
  return settings.toSafeJSON();
};

const updateSettings = async (payload, user) => {
  const settings = await FinancialSettings.getSettings();
  const previous = settings.toObject();

  const direct = [
    'costingMethod', 'currency', 'taxRegistered', 'vatEnabled', 'companyTin',
    'taxRegistrationNumber', 'inputVatRecoverableDefault', 'estimateVatFromSales',
    'incomeTaxEnabled', 'incomeTaxRatePercent', 'reportingPeriod'
  ];
  for (const field of direct) {
    if (payload[field] !== undefined) settings[field] = payload[field];
  }

  if (payload.defaultOutputTaxRate !== undefined) {
    settings.defaultOutputTaxRate = payload.defaultOutputTaxRate || undefined;
  }
  if (payload.defaultInputTaxRate !== undefined) {
    settings.defaultInputTaxRate = payload.defaultInputTaxRate || undefined;
  }

  for (const group of ['matchingRules', 'ocr', 'reportPreferences']) {
    if (payload[group] && typeof payload[group] === 'object') {
      settings[group] = { ...settings[group].toObject?.() ?? settings[group], ...payload[group] };
    }
  }

  // An API key sent as an empty string keeps the existing secret.
  if (payload.ocr && payload.ocr.apiKey === '' && settings.ocr?.apiKey) {
    settings.ocr.apiKey = settings.ocr.apiKey;
  }

  settings.updatedBy = user?._id;
  await settings.save();

  const { logFinancialAction, FINANCIAL_ACTIONS } = require('./financialAuditService');
  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.SETTINGS_UPDATE,
    entity: 'FinancialSettings',
    entityId: settings._id,
    description: 'Financial settings updated',
    previousValue: previous,
    newValue: settings.toObject()
  });

  return settings;
};

const listTaxRates = async ({ activeOnly = false } = {}) => {
  const filter = activeOnly ? { isActive: true } : {};
  return TaxRate.find(filter).populate('category', 'name code').sort({ createdAt: -1 });
};

const createTaxRate = async (payload, user) => {
  const rate = await TaxRate.create({
    name: payload.name,
    code: String(payload.code || payload.name || '').toUpperCase().replace(/\s+/g, '_'),
    ratePercent: payload.ratePercent,
    category: payload.category || undefined,
    appliesTo: payload.appliesTo || 'BOTH',
    inputRecoverable: payload.inputRecoverable !== false,
    effectiveFrom: payload.effectiveFrom || new Date(),
    effectiveTo: payload.effectiveTo || undefined,
    isDefaultPurchase: Boolean(payload.isDefaultPurchase),
    isDefaultSales: Boolean(payload.isDefaultSales),
    isActive: payload.isActive !== false,
    notes: payload.notes || '',
    createdBy: user?._id
  });
  const { logFinancialAction, FINANCIAL_ACTIONS } = require('./financialAuditService');
  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.TAX_RATE_CREATE,
    entity: 'TaxRate',
    entityId: rate._id,
    description: `Tax rate created: ${rate.name} (${rate.ratePercent}%)`,
    newValue: rate.toObject()
  });
  return rate;
};

const updateTaxRate = async (id, payload, user) => {
  const rate = await TaxRate.findById(id);
  if (!rate) {
    const ApiError = require('../utils/ApiError');
    throw new ApiError(404, 'Tax rate not found.');
  }
  const previous = rate.toObject();
  const fields = [
    'name', 'code', 'ratePercent', 'category', 'appliesTo', 'inputRecoverable',
    'effectiveFrom', 'effectiveTo', 'isDefaultPurchase', 'isDefaultSales', 'isActive', 'notes'
  ];
  for (const field of fields) {
    if (payload[field] !== undefined) rate[field] = payload[field] === '' ? undefined : payload[field];
  }
  await rate.save();
  const { logFinancialAction, FINANCIAL_ACTIONS } = require('./financialAuditService');
  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.TAX_RATE_UPDATE,
    entity: 'TaxRate',
    entityId: rate._id,
    description: `Tax rate updated: ${rate.name}`,
    previousValue: previous,
    newValue: rate.toObject()
  });
  return rate;
};

const deleteTaxRate = async (id, user) => {
  const rate = await TaxRate.findById(id);
  if (!rate) {
    const ApiError = require('../utils/ApiError');
    throw new ApiError(404, 'Tax rate not found.');
  }
  const previous = rate.toObject();
  // Soft-deactivate to preserve historical invoices that reference this rate.
  rate.isActive = false;
  await rate.save();
  const { logFinancialAction, FINANCIAL_ACTIONS } = require('./financialAuditService');
  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.TAX_RATE_DELETE,
    entity: 'TaxRate',
    entityId: rate._id,
    description: `Tax rate deactivated: ${rate.name}`,
    previousValue: previous,
    newValue: rate.toObject()
  });
  return rate;
};

module.exports = {
  ensureFinancialDefaults,
  getSettings,
  getSafeSettings,
  updateSettings,
  listTaxRates,
  createTaxRate,
  updateTaxRate,
  deleteTaxRate
};
