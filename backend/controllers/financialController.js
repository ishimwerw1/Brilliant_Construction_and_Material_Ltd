const fs = require('fs');
const path = require('path');
const InvoiceDocument = require('../models/InvoiceDocument');
const PurchaseEbmInvoice = require('../models/PurchaseEbmInvoice');
const SalesEbmInvoice = require('../models/SalesEbmInvoice');
const TaxCategory = require('../models/TaxCategory');
const TaxRate = require('../models/TaxRate');
const FinancialEntry = require('../models/FinancialEntry');
const FinancialAuditLog = require('../models/FinancialAuditLog');
const InvoiceReconciliation = require('../models/InvoiceReconciliation');
const ApiError = require('../utils/ApiError');
const { wrapAsync } = require('../middleware/errorHandler');
const { UPLOAD_DIR } = require('../config/paths');
const { round2 } = require('../utils/money');
const ebmInvoiceService = require('../services/ebmInvoiceService');
const invoiceExtractionService = require('../services/invoiceExtractionService');
const financialSettingsService = require('../services/financialSettingsService');
const financialDashboardService = require('../services/financialDashboardService');
const profitLossService = require('../services/profitLossService');
const reconciliationService = require('../services/reconciliationService');
const financialReportService = require('../services/financialReportService');
const { logFinancialAction, FINANCIAL_ACTIONS } = require('../services/financialAuditService');

const normalizeType = (raw) => {
  const value = String(raw || '').toLowerCase();
  if (value.startsWith('purch')) return 'PURCHASE';
  if (value.startsWith('sal')) return 'SALES';
  throw new ApiError(400, 'Invoice type must be purchase or sales.');
};

const invoiceModel = (type) => (type === 'PURCHASE' ? PurchaseEbmInvoice : SalesEbmInvoice);

// ---------------------------------------------------------------------------
// Dashboard / analysis
// ---------------------------------------------------------------------------
exports.dashboard = wrapAsync(async (req, res) => {
  const data = await financialDashboardService.getDashboard({
    from: req.query.from,
    to: req.query.to
  });
  res.json({ success: true, data });
});

exports.profitLoss = wrapAsync(async (req, res) => {
  const data = await profitLossService.computeProfitLoss({
    from: req.query.from,
    to: req.query.to
  });
  res.json({ success: true, data });
});

exports.profitTrend = wrapAsync(async (req, res) => {
  const data = await profitLossService.buildProfitTrend({
    from: req.query.from,
    to: req.query.to,
    granularity: req.query.granularity
  });
  res.json({ success: true, data });
});

exports.vat = wrapAsync(async (req, res) => {
  const data = await profitLossService.computeVatAnalysis({
    from: req.query.from,
    to: req.query.to
  });
  res.json({ success: true, data });
});

// ---------------------------------------------------------------------------
// EBM invoices
// ---------------------------------------------------------------------------
exports.listInvoices = wrapAsync(async (req, res) => {
  const type = normalizeType(req.params.type);
  const data = await ebmInvoiceService.listInvoices({ type, query: req.query });
  res.json({ success: true, data });
});

exports.getInvoice = wrapAsync(async (req, res) => {
  const type = normalizeType(req.params.type);
  const data = await ebmInvoiceService.getInvoice({ type, id: req.params.id });
  res.json({ success: true, data });
});

exports.createInvoice = wrapAsync(async (req, res) => {
  const type = normalizeType(req.params.type || req.body.invoiceType);
  const invoice = await ebmInvoiceService.createInvoice({ type, payload: req.body, user: req.user });
  res.status(201).json({
    success: true,
    message: `${type === 'PURCHASE' ? 'Purchase' : 'Sales'} EBM invoice registered.`,
    data: { invoice }
  });
});

exports.updateInvoice = wrapAsync(async (req, res) => {
  const type = normalizeType(req.params.type);
  const invoice = await ebmInvoiceService.updateInvoice({
    type,
    id: req.params.id,
    payload: req.body,
    user: req.user
  });
  res.json({ success: true, message: 'EBM invoice updated.', data: { invoice } });
});

exports.approveInvoice = wrapAsync(async (req, res) => {
  const type = normalizeType(req.params.type);
  const invoice = await ebmInvoiceService.approveInvoice({ type, id: req.params.id, user: req.user });
  res.json({ success: true, message: 'EBM invoice approved.', data: { invoice } });
});

exports.voidInvoice = wrapAsync(async (req, res) => {
  const type = normalizeType(req.params.type);
  const invoice = await ebmInvoiceService.voidInvoice({
    type,
    id: req.params.id,
    reason: req.body.reason,
    user: req.user
  });
  res.json({ success: true, message: 'EBM invoice voided.', data: { invoice } });
});

exports.linkInvoice = wrapAsync(async (req, res) => {
  const type = normalizeType(req.params.type);
  const data = await ebmInvoiceService.linkInvoiceToTransaction({
    type,
    id: req.params.id,
    transactionId: req.body.transactionId,
    user: req.user
  });
  res.json({ success: true, message: 'Invoice linked to transaction.', data });
});

// ---------------------------------------------------------------------------
// Invoice documents (upload, preview, metadata)
// ---------------------------------------------------------------------------
exports.uploadDocument = wrapAsync(async (req, res) => {
  const type = normalizeType(req.body.invoiceType || req.query.invoiceType);
  const settings = await financialSettingsService.getSettings();
  const result = await invoiceExtractionService.processUpload({
    file: req.file,
    invoiceType: type,
    user: req.user,
    ocr: settings.ocr?.toObject ? settings.ocr.toObject() : settings.ocr
  });
  res.status(201).json({
    success: true,
    message: result.extractionOk
      ? 'Document preserved. Review the extracted values before saving.'
      : 'Document preserved. Automatic extraction was not possible; enter the invoice manually.',
    data: result
  });
});

exports.listDocuments = wrapAsync(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Number(req.query.limit) || 20);
  const filter = {};
  if (req.query.type && req.query.type !== 'ALL') filter.invoiceType = normalizeType(req.query.type);
  if (req.query.status && req.query.status !== 'ALL') filter.status = req.query.status;
  if (req.query.search?.trim()) filter.originalName = new RegExp(req.query.search.trim(), 'i');

  const [documents, total] = await Promise.all([
    InvoiceDocument.find(filter)
      .populate('uploadedBy', 'fullName username')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    InvoiceDocument.countDocuments(filter)
  ]);
  res.json({
    success: true,
    data: { documents, total, page, pages: Math.ceil(total / limit) || 1 }
  });
});

exports.getDocument = wrapAsync(async (req, res) => {
  const document = await InvoiceDocument.findById(req.params.id)
    .populate('uploadedBy', 'fullName username')
    .populate('reviewedBy', 'fullName username');
  if (!document) throw new ApiError(404, 'Invoice document not found.');
  res.json({ success: true, data: { document } });
});

exports.previewDocument = wrapAsync(async (req, res) => {
  const document = await InvoiceDocument.findById(req.params.id);
  if (!document) throw new ApiError(404, 'Invoice document not found.');
  const base = path.resolve(UPLOAD_DIR);
  const absolute = path.resolve(base, document.relativePath);
  if (absolute !== base && !absolute.startsWith(base + path.sep)) {
    throw new ApiError(400, 'Invalid document path.');
  }
  if (!fs.existsSync(absolute)) {
    throw new ApiError(404, 'The stored document file could not be found.');
  }
  res.setHeader('Content-Type', document.mimeType);
  res.setHeader('Content-Length', document.size);
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(document.originalName || document.storedName)}`
  );
  res.setHeader('Cache-Control', 'private, max-age=60');
  fs.createReadStream(absolute).pipe(res);
});

// ---------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------
exports.runReconciliation = wrapAsync(async (req, res) => {
  const invoiceType = normalizeType(req.body.invoiceType);
  const data = await reconciliationService.runReconciliation({
    invoiceType,
    invoiceId: req.body.invoiceId,
    transactionId: req.body.transactionId,
    note: req.body.note,
    user: req.user
  });
  res.json({ success: true, message: 'Reconciliation completed.', data });
});

exports.listReconciliations = wrapAsync(async (req, res) => {
  const data = await reconciliationService.listReconciliations({
    ...req.query,
    type: req.query.type && req.query.type !== 'ALL' ? normalizeType(req.query.type) : undefined
  });
  res.json({ success: true, data });
});

exports.getReconciliation = wrapAsync(async (req, res) => {
  const record = await InvoiceReconciliation.findById(req.params.id)
    .populate('purchaseInvoice', 'invoiceNumber invoiceDate supplierName totalAmount status')
    .populate('salesInvoice', 'invoiceNumber invoiceDate customerName totalAmount status')
    .populate('transaction', 'purchaseNumber saleNumber totalAmount total')
    .populate('matchedBy', 'fullName username')
    .populate('resolvedBy', 'fullName username');
  if (!record) throw new ApiError(404, 'Reconciliation record not found.');
  res.json({ success: true, data: { reconciliation: record } });
});

exports.manualMatch = wrapAsync(async (req, res) => {
  const data = await reconciliationService.manualMatch({
    reconciliationId: req.params.id,
    transactionId: req.body.transactionId,
    note: req.body.note,
    user: req.user
  });
  res.json({ success: true, message: 'Invoice matched manually.', data });
});

exports.resolveReconciliation = wrapAsync(async (req, res) => {
  const reconciliation = await reconciliationService.resolveReconciliation({
    reconciliationId: req.params.id,
    resolutionNote: req.body.resolutionNote,
    user: req.user
  });
  res.json({ success: true, message: 'Discrepancy resolved.', data: { reconciliation } });
});

exports.candidates = wrapAsync(async (req, res) => {
  const invoiceType = normalizeType(req.query.invoiceType);
  const Model = invoiceModel(invoiceType);
  const invoice = await Model.findById(req.query.invoiceId).lean();
  if (!invoice) throw new ApiError(404, 'EBM invoice not found.');
  const settings = await financialSettingsService.getSettings();
  const data = await reconciliationService.findCandidates({ invoice, invoiceType, settings });
  res.json({ success: true, data: { candidates: data } });
});

exports.listProductMappings = wrapAsync(async (req, res) => {
  const data = await reconciliationService.listProductMappings({
    ...req.query,
    type: req.query.type && req.query.type !== 'ALL' ? normalizeType(req.query.type) : undefined
  });
  res.json({ success: true, data: { mappings: data } });
});

exports.createProductMapping = wrapAsync(async (req, res) => {
  const invoiceType = req.body.invoiceType ? normalizeType(req.body.invoiceType) : 'BOTH';
  const mapping = await reconciliationService.createProductMapping({
    invoiceType,
    rawName: req.body.rawName,
    rawSku: req.body.rawSku,
    product: req.body.product,
    supplier: req.body.supplier,
    customer: req.body.customer,
    user: req.user
  });
  res.status(201).json({ success: true, message: 'Product mapping saved.', data: { mapping } });
});

// ---------------------------------------------------------------------------
// Reports & exports
// ---------------------------------------------------------------------------
exports.getReport = wrapAsync(async (req, res) => {
  const data = await financialReportService.buildReport({
    report: req.params.report,
    from: req.query.from,
    to: req.query.to,
    granularity: req.query.granularity,
    status: req.query.status
  });
  res.json({ success: true, data });
});

exports.exportReport = wrapAsync(async (req, res) => {
  const result = await financialReportService.exportReport({
    report: req.params.report,
    format: req.query.format,
    from: req.query.from,
    to: req.query.to,
    granularity: req.query.granularity,
    status: req.query.status
  });

  await logFinancialAction({
    user: req.user,
    action: FINANCIAL_ACTIONS.REPORT_EXPORT,
    entity: 'FinancialReport',
    entityId: req.params.report,
    description: `Exported ${req.params.report} report as ${path.extname(result.filename).replace('.', '').toUpperCase()}`,
    newValue: { report: req.params.report, from: req.query.from, to: req.query.to, format: req.query.format }
  });

  res.setHeader('Content-Type', result.mimeType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`
  );
  res.setHeader('Content-Length', result.buffer.length);
  res.send(result.buffer);
});

// ---------------------------------------------------------------------------
// Settings, tax configuration, entries and audit trail
// ---------------------------------------------------------------------------
exports.getSettings = wrapAsync(async (_req, res) => {
  const settings = await financialSettingsService.getSafeSettings();
  res.json({ success: true, data: { settings } });
});

exports.updateSettings = wrapAsync(async (req, res) => {
  const settings = await financialSettingsService.updateSettings(req.body, req.user);
  res.json({
    success: true,
    message: 'Financial settings updated.',
    data: { settings: settings.toSafeJSON() }
  });
});

exports.listTaxCategories = wrapAsync(async (_req, res) => {
  const categories = await TaxCategory.find().sort({ isSystem: -1, name: 1 }).lean();
  res.json({ success: true, data: { categories } });
});

exports.createTaxCategory = wrapAsync(async (req, res) => {
  const code = String(req.body.code || req.body.name || '').trim().toUpperCase().replace(/\s+/g, '_');
  if (!req.body.name?.trim() || !code) throw new ApiError(400, 'Category name and code are required.');
  const existing = await TaxCategory.findOne({ $or: [{ code }, { name: req.body.name.trim() }] });
  if (existing) throw new ApiError(409, 'A tax category with this name or code already exists.');
  const category = await TaxCategory.create({
    name: req.body.name.trim(),
    code,
    description: req.body.description || '',
    isDefault: Boolean(req.body.isDefault),
    isActive: req.body.isActive !== false
  });
  await logFinancialAction({
    user: req.user,
    action: FINANCIAL_ACTIONS.TAX_CATEGORY_CREATE,
    entity: 'TaxCategory',
    entityId: category._id,
    description: `Tax category created: ${category.name}`,
    newValue: category.toObject()
  });
  res.status(201).json({ success: true, message: 'Tax category created.', data: { category } });
});

exports.listTaxRates = wrapAsync(async (req, res) => {
  const rates = await financialSettingsService.listTaxRates({
    activeOnly: req.query.activeOnly === 'true'
  });
  res.json({ success: true, data: { rates } });
});

exports.createTaxRate = wrapAsync(async (req, res) => {
  const rate = await financialSettingsService.createTaxRate(req.body, req.user);
  res.status(201).json({ success: true, message: 'Tax rate created.', data: { rate } });
});

exports.updateTaxRate = wrapAsync(async (req, res) => {
  const rate = await financialSettingsService.updateTaxRate(req.params.id, req.body, req.user);
  res.json({ success: true, message: 'Tax rate updated.', data: { rate } });
});

exports.deleteTaxRate = wrapAsync(async (req, res) => {
  const rate = await financialSettingsService.deleteTaxRate(req.params.id, req.user);
  res.json({ success: true, message: 'Tax rate deactivated.', data: { rate } });
});

exports.listEntries = wrapAsync(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Number(req.query.limit) || 20);
  const filter = {};
  if (req.query.type && req.query.type !== 'ALL') filter.type = req.query.type;
  if (req.query.from || req.query.to) {
    filter.date = {};
    if (req.query.from) filter.date.$gte = new Date(req.query.from);
    if (req.query.to) filter.date.$lte = new Date(`${req.query.to}T23:59:59.999Z`);
  }
  const [entries, total] = await Promise.all([
    FinancialEntry.find(filter)
      .populate('createdBy', 'fullName username')
      .sort({ date: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    FinancialEntry.countDocuments(filter)
  ]);
  const totals = await FinancialEntry.aggregate([
    { $match: filter },
    { $group: { _id: '$type', total: { $sum: '$amount' } } }
  ]);
  res.json({
    success: true,
    data: {
      entries,
      total,
      page,
      pages: Math.ceil(total / limit) || 1,
      totals: totals.reduce((acc, row) => ({ ...acc, [row._id]: round2(row.total) }), {})
    }
  });
});

exports.createEntry = wrapAsync(async (req, res) => {
  const type = String(req.body.type || '').toUpperCase();
  if (!['INCOME', 'EXPENSE'].includes(type)) throw new ApiError(400, 'Entry type must be INCOME or EXPENSE.');
  if (!req.body.category?.trim()) throw new ApiError(400, 'Entry category is required.');
  if (!(Number(req.body.amount) > 0)) throw new ApiError(400, 'Entry amount must be greater than zero.');
  const entry = await FinancialEntry.create({
    type,
    category: req.body.category.trim(),
    amount: round2(req.body.amount),
    date: req.body.date ? new Date(req.body.date) : new Date(),
    description: req.body.description || '',
    createdBy: req.user._id
  });
  await logFinancialAction({
    user: req.user,
    action: FINANCIAL_ACTIONS.FINANCIAL_ENTRY_CREATE,
    entity: 'FinancialEntry',
    entityId: entry._id,
    description: `${type === 'INCOME' ? 'Other income' : 'Other expense'} recorded: ${entry.category} (${entry.amount})`,
    newValue: entry.toObject()
  });
  res.status(201).json({ success: true, message: 'Entry recorded.', data: { entry } });
});

exports.deleteEntry = wrapAsync(async (req, res) => {
  const entry = await FinancialEntry.findById(req.params.id);
  if (!entry) throw new ApiError(404, 'Financial entry not found.');
  if (!String(req.body.reason || req.query.reason || '').trim()) {
    throw new ApiError(400, 'A reason is required to remove a financial entry.');
  }
  const previous = entry.toObject();
  await entry.deleteOne();
  await logFinancialAction({
    user: req.user,
    action: FINANCIAL_ACTIONS.FINANCIAL_ENTRY_DELETE,
    entity: 'FinancialEntry',
    entityId: entry._id,
    description: `Financial entry removed: ${entry.category} (${entry.amount})`,
    previousValue: previous,
    reason: req.body.reason || req.query.reason
  });
  res.json({ success: true, message: 'Financial entry removed.' });
});

exports.listAuditLogs = wrapAsync(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(200, Number(req.query.limit) || 30);
  const filter = {};
  if (req.query.action && req.query.action !== 'ALL') filter.action = req.query.action;
  if (req.query.entity) filter.entity = req.query.entity;
  if (req.query.search?.trim()) {
    const s = new RegExp(req.query.search.trim(), 'i');
    filter.$or = [{ description: s }, { userName: s }, { reason: s }];
  }
  if (req.query.from || req.query.to) {
    filter.createdAt = {};
    if (req.query.from) filter.createdAt.$gte = new Date(req.query.from);
    if (req.query.to) filter.createdAt.$lte = new Date(`${req.query.to}T23:59:59.999Z`);
  }
  const [logs, total] = await Promise.all([
    FinancialAuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    FinancialAuditLog.countDocuments(filter)
  ]);
  res.json({ success: true, data: { logs, total, page, pages: Math.ceil(total / limit) || 1 } });
});

exports.taxRatesForForm = wrapAsync(async (_req, res) => {
  const rates = await TaxRate.find({ isActive: true })
    .populate('category', 'name code')
    .sort({ ratePercent: 1 })
    .lean();
  res.json({ success: true, data: { rates } });
});

exports.invoiceSummary = wrapAsync(async (_req, res) => {
  const [purchase, sales] = await Promise.all([
    PurchaseEbmInvoice.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 }, total: { $sum: '$totalAmount' } } }
    ]),
    SalesEbmInvoice.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 }, total: { $sum: '$totalAmount' } } }
    ])
  ]);
  const shape = (rows) => rows.reduce((acc, row) => ({
    ...acc,
    [row._id]: { count: row.count, total: round2(row.total) }
  }), {});
  res.json({ success: true, data: { purchase: shape(purchase), sales: shape(sales) } });
});
