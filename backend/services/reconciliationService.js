const PurchaseEbmInvoice = require('../models/PurchaseEbmInvoice');
const SalesEbmInvoice = require('../models/SalesEbmInvoice');
const Purchase = require('../models/Purchase');
const Sale = require('../models/Sale');
const Product = require('../models/Product');
const InvoiceReconciliation = require('../models/InvoiceReconciliation');
const InvoiceProductMapping = require('../models/InvoiceProductMapping');
const ApiError = require('../utils/ApiError');
const { round2 } = require('../utils/money');
const { getSettings } = require('./financialSettingsService');
const { logFinancialAction, FINANCIAL_ACTIONS } = require('./financialAuditService');

const normalizeName = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const amountClose = (invoiceAmount, systemAmount, percent) => {
  const diff = Math.abs(round2(invoiceAmount) - round2(systemAmount));
  const tolerance = Math.max(0.01, Math.abs(systemAmount) * (Number(percent) || 0) / 100);
  return diff <= tolerance;
};

const resolveProduct = async (item, { invoiceType, supplier, customer }) => {
  if (item.product) {
    const existing = await Product.findById(item.product).select('name sku unit').lean();
    if (existing) return existing;
  }
  const rawSku = String(item.sku || '').trim();
  if (rawSku) {
    const bySku = await Product.findOne({ sku: new RegExp(`^${escapeRegex(rawSku)}$`, 'i') }).select('name sku unit').lean();
    if (bySku) return bySku;
  }
  const normalized = normalizeName(item.productName);
  if (normalized) {
    const mapping = await InvoiceProductMapping.findOne({
      normalizedName: normalized,
      $or: [{ invoiceType }, { invoiceType: 'BOTH' },
        ...(invoiceType === 'PURCHASE' ? [{ supplier }] : [{ customer }])]
    }).sort({ usageCount: -1 }).lean();
    if (mapping) {
      const mapped = await Product.findById(mapping.product).select('name sku unit').lean();
      if (mapped) return mapped;
    }
    const byName = await Product.findOne({ name: new RegExp(`^${escapeRegex(item.productName)}$`, 'i') })
      .select('name sku unit').lean();
    if (byName) return byName;
  }
  return null;
};

const compare = async ({ invoice, invoiceType, transaction, settings }) => {
  if (!transaction) {
    return {
      status: 'UNMATCHED',
      score: 0,
      itemMatches: [],
      discrepancies: [{
        code: 'NO_TRANSACTION',
        message: invoiceType === 'PURCHASE'
          ? 'No purchase transaction is linked or matched to this purchase invoice.'
          : 'No sale transaction is linked or matched to this sales invoice.'
      }]
    };
  }

  const systemItems = (transaction.items || []).map((it, index) => ({
    index,
    product: it.product ? String(it.product) : '',
    productName: it.productName,
    sku: it.sku || '',
    quantity: Number(it.quantity) || 0,
    amount: Number(it.subtotal) || 0,
    unitPrice: invoiceType === 'PURCHASE' ? Number(it.costPrice) || 0 : Number(it.unitPrice) || 0
  }));
  const usedSystemIndexes = new Set();
  const itemMatches = [];
  const discrepancies = [];

  for (let i = 0; i < (invoice.items || []).length; i += 1) {
    const item = invoice.items[i];
    const product = await resolveProduct(item, {
      invoiceType,
      supplier: invoice.supplier,
      customer: invoice.customer
    });

    let systemItem = null;
    if (product) {
      systemItem = systemItems.find((s) => s.product === String(product._id) && !usedSystemIndexes.has(s.index)) || null;
    }
    if (!systemItem) {
      const normalized = normalizeName(item.productName);
      systemItem = systemItems.find((s) => normalizeName(s.productName) === normalized && !usedSystemIndexes.has(s.index)) || null;
    }

    if (!systemItem) {
      itemMatches.push({
        invoiceItemIndex: i,
        product: product?._id,
        productName: item.productName,
        status: product ? 'MISSING_IN_SYSTEM' : 'UNMAPPED',
        invoiceQuantity: Number(item.quantity) || 0,
        systemQuantity: 0,
        invoiceAmount: Number(item.taxableAmount) || 0,
        systemAmount: 0
      });
      discrepancies.push({
        code: product ? 'ITEM_NOT_IN_TRANSACTION' : 'PRODUCT_NOT_MAPPED',
        message: product
          ? `Invoice item "${item.productName}" has no matching line in the selected ${invoiceType === 'PURCHASE' ? 'purchase' : 'sale'}.`
          : `Invoice item "${item.productName}" is not mapped to an inventory product.`,
        itemIndex: i,
        invoiceValue: item.productName,
        systemValue: null
      });
      continue;
    }

    usedSystemIndexes.add(systemItem.index);
    const invoiceQty = Number(item.quantity) || 0;
    const systemQty = Number(systemItem.quantity) || 0;
    const invoiceAmt = Number(item.taxableAmount) || 0;
    const systemAmt = Number(systemItem.amount) || 0;
    const qtyOk = Math.abs(invoiceQty - systemQty) < 0.001;
    const amtOk = amountClose(invoiceAmt, systemAmt, settings.matchingRules?.amountTolerancePercent);

    let status = 'MATCHED';
    if (!qtyOk) status = 'QUANTITY_MISMATCH';
    else if (!amtOk) status = 'AMOUNT_MISMATCH';

    if (!qtyOk) {
      discrepancies.push({
        code: 'QUANTITY_MISMATCH',
        message: `Quantity differs for "${item.productName}": invoice ${invoiceQty} vs system ${systemQty}.`,
        itemIndex: i,
        invoiceValue: invoiceQty,
        systemValue: systemQty
      });
    }
    if (!amtOk) {
      discrepancies.push({
        code: 'AMOUNT_MISMATCH',
        message: `Taxable amount differs for "${item.productName}": invoice ${round2(invoiceAmt)} vs system ${round2(systemAmt)}.`,
        itemIndex: i,
        invoiceValue: round2(invoiceAmt),
        systemValue: round2(systemAmt)
      });
    }

    itemMatches.push({
      invoiceItemIndex: i,
      systemItemIndex: systemItem.index,
      product: product?._id,
      productName: item.productName,
      status,
      invoiceQuantity: invoiceQty,
      systemQuantity: systemQty,
      invoiceAmount: round2(invoiceAmt),
      systemAmount: round2(systemAmt)
    });
  }

  const unmatchedSystem = systemItems.filter((s) => !usedSystemIndexes.has(s.index));
  for (const s of unmatchedSystem) {
    discrepancies.push({
      code: 'SYSTEM_ITEM_MISSING_FROM_INVOICE',
      message: `System ${invoiceType === 'PURCHASE' ? 'purchase' : 'sale'} line "${s.productName}" has no matching EBM invoice line.`,
      itemIndex: null,
      invoiceValue: null,
      systemValue: s.productName
    });
  }

  const systemTotal = invoiceType === 'PURCHASE'
    ? Number(transaction.totalAmount) || 0
    : Number(transaction.total) || 0;
  const totalsOk = amountClose(Number(invoice.totalAmount) || 0, systemTotal, settings.matchingRules?.amountTolerancePercent);
  if (!totalsOk) {
    discrepancies.push({
      code: 'TOTAL_MISMATCH',
      message: `Invoice total differs from the system transaction total: invoice ${round2(invoice.totalAmount)} vs system ${round2(systemTotal)}.`,
      invoiceValue: round2(invoice.totalAmount),
      systemValue: round2(systemTotal)
    });
  }

  if (transaction.status === 'CANCELLED') {
    discrepancies.push({
      code: 'TRANSACTION_CANCELLED',
      message: 'The matched transaction is cancelled.',
      invoiceValue: invoice.status,
      systemValue: transaction.status
    });
  }

  const matchedCount = itemMatches.filter((m) => m.status === 'MATCHED').length;
  const mismatchCount = itemMatches.filter((m) => m.status === 'QUANTITY_MISMATCH' || m.status === 'AMOUNT_MISMATCH').length;
  const unmappedCount = itemMatches.filter((m) => m.status === 'UNMAPPED' || m.status === 'MISSING_IN_SYSTEM').length;
  const score = itemMatches.length
    ? round2(((matchedCount + (mismatchCount > 0 ? 0 : 0.5)) / itemMatches.length) * 100)
    : 0;

  let status;
  if (mismatchCount > 0 || !totalsOk) status = 'MISMATCH';
  else if (unmappedCount > 0) status = matchedCount > 0 ? 'PARTIALLY_MATCHED' : 'PENDING_REVIEW';
  else if (matchedCount === itemMatches.length && unmatchedSystem.length === 0) status = 'MATCHED';
  else status = 'PARTIALLY_MATCHED';

  return { status, score: Math.min(100, score), itemMatches, discrepancies };
};

const findCandidates = async ({ invoice, invoiceType, settings }) => {
  const rules = settings.matchingRules || {};
  const dateWindow = (Number(rules.dateToleranceDays) || 7) * 86400000;
  const invoiceDate = new Date(invoice.invoiceDate).getTime();
  const Model = invoiceType === 'PURCHASE' ? Purchase : Sale;
  const partyField = invoiceType === 'PURCHASE' ? 'supplier' : 'customer';
  const totalField = invoiceType === 'PURCHASE' ? 'totalAmount' : 'total';
  const numberField = invoiceType === 'PURCHASE' ? 'supplierInvoiceNumber' : 'saleNumber';

  const filter = {
    createdAt: {
      $gte: new Date(invoiceDate - dateWindow),
      $lte: new Date(invoiceDate + dateWindow)
    }
  };
  if (invoice[partyField]) filter[partyField] = invoice[partyField];

  const rows = await Model.find(filter)
    .select(`${numberField} ${totalField} createdAt ${partyField} items`)
    .populate(partyField, 'name')
    .limit(100)
    .lean();

  const scored = rows.map((row) => {
    let score = 0;
    const numberMatches = normalizeName(row[numberField]) === normalizeName(invoice.invoiceNumber);
    if (numberMatches) score += 60;
    const amountMatches = amountClose(invoice.totalAmount, row[totalField], rules.amountTolerancePercent);
    if (amountMatches) score += 20;
    if (row[partyField]) score += 10;
    const days = Math.abs(new Date(row.createdAt).getTime() - invoiceDate) / 86400000;
    score += Math.max(0, 10 - days);
    return {
      transactionId: row._id,
      transactionNumber: row[numberField] || String(row._id),
      date: row.createdAt,
      total: round2(row[totalField]),
      score: round2(score),
      numberMatches,
      amountMatches
    };
  });

  return scored.sort((a, b) => b.score - a.score).slice(0, 8);
};

const upsertReconciliation = async ({
  invoice,
  invoiceType,
  transactionModel,
  transaction,
  result,
  candidates,
  method,
  user,
  note
}) => {
  const invoiceFilter = invoiceType === 'PURCHASE'
    ? { purchaseInvoice: invoice._id }
    : { salesInvoice: invoice._id };
  let record = await InvoiceReconciliation.findOne(invoiceFilter);
  if (!record) record = new InvoiceReconciliation({ ...invoiceFilter, invoiceType });

  record.invoiceType = invoiceType;
  record.invoiceNumber = invoice.invoiceNumber;
  record.transactionModel = transactionModel || 'NONE';
  record.transaction = transaction?._id;
  record.transactionNumber = transaction
    ? (invoiceType === 'PURCHASE' ? transaction.purchaseNumber : transaction.saleNumber) || ''
    : '';
  record.status = result.status;
  record.method = method;
  record.score = result.score;
  record.discrepancies = result.discrepancies;
  record.itemMatches = result.itemMatches;
  record.candidates = candidates || [];
  record.matchedBy = user?._id;
  record.matchedAt = new Date();
  record.history.push({
    status: result.status,
    method,
    score: result.score,
    note: note || '',
    user: user?._id,
    userName: user?.fullName || user?.username || 'system',
    at: new Date()
  });
  await record.save();
  return record;
};

const runReconciliation = async ({ invoiceType, invoiceId, transactionId, user, note }) => {
  if (!['PURCHASE', 'SALES'].includes(invoiceType)) {
    throw new ApiError(400, 'Invoice type must be PURCHASE or SALES.');
  }
  const Model = invoiceType === 'PURCHASE' ? PurchaseEbmInvoice : SalesEbmInvoice;
  const invoice = await Model.findById(invoiceId);
  if (!invoice) throw new ApiError(404, 'EBM invoice not found.');
  if (invoice.status === 'VOID') throw new ApiError(400, 'Voided invoices cannot be reconciled.');

  const settings = await getSettings();
  const TransactionModel = invoiceType === 'PURCHASE' ? Purchase : Sale;
  const linkField = invoiceType === 'PURCHASE' ? 'purchase' : 'sale';

  let transaction = null;
  let method = 'AUTO';
  if (transactionId) {
    transaction = await TransactionModel.findById(transactionId);
    if (!transaction) throw new ApiError(404, 'Selected transaction not found.');
    method = 'MANUAL';
  } else if (invoice[linkField]) {
    transaction = await TransactionModel.findById(invoice[linkField]);
  }

  const candidates = await findCandidates({ invoice, invoiceType, settings });
  if (!transaction) {
    const best = candidates[0];
    const threshold = Number(settings.matchingRules?.autoMatchThreshold) || 80;
    if (best && best.score >= threshold) {
      transaction = await TransactionModel.findById(best.transactionId);
    }
  }

  let result;
  if (transaction) {
    result = await compare({ invoice, invoiceType, transaction, settings });
  } else {
    result = {
      status: 'UNMATCHED',
      score: 0,
      itemMatches: [],
      discrepancies: [{
        code: 'NO_TRANSACTION',
        message: invoiceType === 'PURCHASE'
          ? 'No purchase transaction could be matched. Select the correct purchase manually.'
          : 'No sale transaction could be matched. Select the correct sale manually.'
      }]
    };
  }

  const record = await upsertReconciliation({
    invoice,
    invoiceType,
    transactionModel: transaction ? (invoiceType === 'PURCHASE' ? 'Purchase' : 'Sale') : 'NONE',
    transaction,
    result,
    candidates,
    method,
    user,
    note
  });

  invoice.reconciliationStatus = result.status;
  if (invoiceType === 'PURCHASE') invoice.matchedPurchase = transaction?._id;
  else invoice.matchedSale = transaction?._id;
  await invoice.save();

  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.RECONCILIATION_RUN,
    entity: 'InvoiceReconciliation',
    entityId: record._id,
    description: `Reconciliation run for ${invoiceType} invoice ${invoice.invoiceNumber}: ${result.status}`,
    newValue: { status: result.status, score: result.score, transaction: record.transactionNumber },
    reason: note || ''
  });

  return { reconciliation: record, invoice, transaction };
};

const manualMatch = async ({ reconciliationId, transactionId, user, note }) => {
  const record = await InvoiceReconciliation.findById(reconciliationId);
  if (!record) throw new ApiError(404, 'Reconciliation record not found.');
  if (record.status === 'VOID') throw new ApiError(400, 'Cancelled reconciliation cannot be changed.');
  const invoiceType = record.invoiceType;
  const invoiceId = invoiceType === 'PURCHASE' ? record.purchaseInvoice : record.salesInvoice;
  const result = await runReconciliation({
    invoiceType,
    invoiceId,
    transactionId,
    user,
    note: note || 'Manually matched by administrator'
  });

  result.reconciliation.method = 'MANUAL';
  await result.reconciliation.save();

  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.RECONCILIATION_MATCH,
    entity: 'InvoiceReconciliation',
    entityId: record._id,
    description: `Manual reconciliation match for invoice ${record.invoiceNumber}`,
    newValue: { status: result.reconciliation.status, transaction: result.reconciliation.transactionNumber },
    reason: note || ''
  });
  return result;
};

const resolveReconciliation = async ({ reconciliationId, resolutionNote, user }) => {
  if (!String(resolutionNote || '').trim()) {
    throw new ApiError(400, 'A resolution note explaining the discrepancy is required.');
  }
  const record = await InvoiceReconciliation.findById(reconciliationId);
  if (!record) throw new ApiError(404, 'Reconciliation record not found.');
  const previous = record.toObject();
  record.resolved = true;
  record.resolutionNote = String(resolutionNote).trim();
  record.resolvedBy = user._id;
  record.resolvedAt = new Date();
  record.status = 'MATCHED';
  record.history.push({
    status: 'MATCHED',
    method: record.method,
    score: record.score,
    note: `Resolved: ${record.resolutionNote}`,
    user: user._id,
    userName: user.fullName || user.username,
    at: new Date()
  });
  await record.save();

  const Model = record.invoiceType === 'PURCHASE' ? PurchaseEbmInvoice : SalesEbmInvoice;
  await Model.findByIdAndUpdate(
    record.invoiceType === 'PURCHASE' ? record.purchaseInvoice : record.salesInvoice,
    { $set: { reconciliationStatus: 'MATCHED' } }
  );

  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.RECONCILIATION_RESOLVE,
    entity: 'InvoiceReconciliation',
    entityId: record._id,
    description: `Reconciliation discrepancy resolved for invoice ${record.invoiceNumber}`,
    previousValue: { status: previous.status, resolved: previous.resolved },
    newValue: { status: record.status, resolved: true },
    reason: record.resolutionNote
  });
  return record;
};

const listReconciliations = async (query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Number(query.limit) || 20);
  const filter = {};
  if (query.type && query.type !== 'ALL') filter.invoiceType = query.type;
  if (query.status && query.status !== 'ALL') filter.status = query.status;
  if (query.search?.trim()) {
    const s = new RegExp(query.search.trim(), 'i');
    filter.$or = [{ invoiceNumber: s }, { transactionNumber: s }];
  }
  if (query.from || query.to) {
    filter.updatedAt = {};
    if (query.from) filter.updatedAt.$gte = new Date(query.from);
    if (query.to) filter.updatedAt.$lte = new Date(`${query.to}T23:59:59.999Z`);
  }

  const [records, total] = await Promise.all([
    InvoiceReconciliation.find(filter)
      .populate('purchaseInvoice', 'invoiceNumber invoiceDate supplierName totalAmount status')
      .populate('salesInvoice', 'invoiceNumber invoiceDate customerName totalAmount status')
      .populate('transaction', 'purchaseNumber saleNumber totalAmount total')
      .populate('matchedBy', 'fullName username')
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    InvoiceReconciliation.countDocuments(filter)
  ]);

  return { reconciliations: records, total, page, pages: Math.ceil(total / limit) || 1 };
};

const createProductMapping = async ({ invoiceType = 'BOTH', rawName, rawSku = '', product, supplier, customer, user }) => {
  if (!rawName?.trim()) throw new ApiError(400, 'Invoice product name is required.');
  if (!product) throw new ApiError(400, 'A product must be selected.');
  const existingProduct = await Product.findById(product).select('name sku');
  if (!existingProduct) throw new ApiError(404, 'Selected product not found.');
  const normalizedName = normalizeName(rawName);
  const mapping = await InvoiceProductMapping.findOneAndUpdate(
    { invoiceType, normalizedName, rawSku: String(rawSku || '').trim() },
    {
      $set: {
        product,
        supplier: supplier || undefined,
        customer: customer || undefined,
        lastUsedAt: new Date(),
        createdBy: user?._id
      },
      $inc: { usageCount: 1 }
    },
    { new: true, upsert: true }
  );
  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.PRODUCT_MAPPING_CREATE,
    entity: 'InvoiceProductMapping',
    entityId: mapping._id,
    description: `Mapped invoice product "${rawName}" to "${existingProduct.name}"`,
    newValue: { product: existingProduct._id, rawName }
  });
  return mapping;
};

const listProductMappings = async (query = {}) => {
  const filter = {};
  if (query.type && query.type !== 'ALL') filter.invoiceType = query.type;
  if (query.search?.trim()) filter.rawName = new RegExp(query.search.trim(), 'i');
  return InvoiceProductMapping.find(filter)
    .populate('product', 'name sku unit')
    .populate('supplier', 'name')
    .populate('customer', 'name')
    .sort({ usageCount: -1, updatedAt: -1 })
    .limit(300);
};

module.exports = {
  normalizeName,
  compare,
  findCandidates,
  runReconciliation,
  manualMatch,
  resolveReconciliation,
  listReconciliations,
  createProductMapping,
  listProductMappings
};
