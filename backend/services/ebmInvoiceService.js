const mongoose = require('mongoose');
const PurchaseEbmInvoice = require('../models/PurchaseEbmInvoice');
const SalesEbmInvoice = require('../models/SalesEbmInvoice');
const Purchase = require('../models/Purchase');
const Sale = require('../models/Sale');
const Product = require('../models/Product');
const Supplier = require('../models/Supplier');
const Customer = require('../models/Customer');
const TaxRate = require('../models/TaxRate');
const InvoiceDocument = require('../models/InvoiceDocument');
const ApiError = require('../utils/ApiError');
const { computeLine, round2, sum } = require('../utils/money');
const { normalizeInvoiceNumber } = require('../models/ebmSchemas');
const { getSettings } = require('./financialSettingsService');
const { logFinancialAction, FINANCIAL_ACTIONS } = require('./financialAuditService');

const TYPES = {
  PURCHASE: {
    Model: PurchaseEbmInvoice,
    label: 'Purchase',
    partyField: 'supplier',
    partyNameField: 'supplierName',
    partyTinField: 'supplierTin',
    linkField: 'purchase',
    relatedNumberField: 'relatedPurchaseNumber',
    sequenceKey: 'ebmPurchaseInvoice',
    prefix: 'EBM-PUR',
    documentField: 'purchaseInvoice',
    partyModel: Supplier
  },
  SALES: {
    Model: SalesEbmInvoice,
    label: 'Sales',
    partyField: 'customer',
    partyNameField: 'customerName',
    partyTinField: 'customerTin',
    linkField: 'sale',
    relatedNumberField: 'relatedSaleNumber',
    sequenceKey: 'ebmSalesInvoice',
    prefix: 'EBM-SAL',
    documentField: 'salesInvoice',
    partyModel: Customer
  }
};

const getTypeConfig = (type) => {
  const cfg = TYPES[String(type || '').toUpperCase()];
  if (!cfg) throw new ApiError(400, 'Invoice type must be PURCHASE or SALES.');
  return cfg;
};

const roundDate = (date) => {
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? new Date() : d;
};

const populateInvoice = (query) => {
  query
    .populate('items.product', 'name sku unit quantity buyingPrice sellingPrice')
    .populate('items.taxRate', 'name code ratePercent')
    .populate('items.taxCategory', 'name code')
    .populate('document', 'originalName mimeType status extractionConfidence')
    .populate('createdBy', 'fullName username')
    .populate('approvedBy', 'fullName username')
    .populate('voidedBy', 'fullName username')
    .populate('duplicateOf', 'invoiceNumber totalAmount invoiceDate');

  const modelName = query.model?.modelName;
  if (modelName === 'PurchaseEbmInvoice') {
    query
      .populate('supplier', 'name phone email address')
      .populate('purchase', 'purchaseNumber totalAmount purchaseDate supplierInvoiceNumber')
      .populate('matchedPurchase', 'purchaseNumber totalAmount');
  } else if (modelName === 'SalesEbmInvoice') {
    query
      .populate('customer', 'name phone email address')
      .populate('sale', 'saleNumber total totalCost status saleType createdAt')
      .populate('matchedSale', 'saleNumber total status');
  }
  return query;
};

const resolveDefaults = async (type, settings) => {
  const field = type === 'PURCHASE' ? 'defaultInputTaxRate' : 'defaultOutputTaxRate';
  if (!settings[field]) return null;
  return TaxRate.findById(settings[field]);
};

const prepareItems = async (rawItems, { type, settings, invoiceDate }) => {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ApiError(400, 'At least one invoice item is required.');
  }

  const rateIds = [...new Set(rawItems.map((i) => i.taxRate).filter(Boolean))];
  const rates = rateIds.length ? await TaxRate.find({ _id: { $in: rateIds } }).lean() : [];
  const rateMap = new Map(rates.map((r) => [String(r._id), r]));
  const defaultRate = await resolveDefaults(type, settings);
  const effectiveAt = roundDate(invoiceDate);

  const isEffectiveRate = (rate) => {
    if (!rate || !rate.isActive) return false;
    if (rate.appliesTo !== 'BOTH' && rate.appliesTo !== type) return false;
    if (new Date(rate.effectiveFrom).getTime() > effectiveAt.getTime()) return false;
    if (rate.effectiveTo && new Date(rate.effectiveTo).getTime() < effectiveAt.getTime()) return false;
    return true;
  };

  const prepared = [];
  for (const raw of rawItems) {
    const quantity = Number(raw.quantity);
    const unitPrice = Number(raw.unitPrice);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new ApiError(400, `Invalid quantity for invoice item "${raw.productName || 'unknown'}".`);
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new ApiError(400, `Invalid unit price for invoice item "${raw.productName || 'unknown'}".`);
    }

    let product = null;
    if (raw.product) {
      product = await Product.findById(raw.product).select('name sku unit').lean();
      if (!product) throw new ApiError(404, 'One of the selected products no longer exists.');
    }

    let rate = raw.taxRate ? rateMap.get(String(raw.taxRate)) : defaultRate;
    if (rate && !isEffectiveRate(rate)) {
      throw new ApiError(400, `The configured tax rate "${rate.name}" is not effective for this invoice date or invoice type.`);
    }
    const ratePercent = raw.taxRatePercent !== undefined && raw.taxRatePercent !== ''
      ? Number(raw.taxRatePercent)
      : Number(rate?.ratePercent) || 0;

    // Only accept an explicit VAT amount when no rate is configured; otherwise
    // the server recomputes it so stored invoices are always internally consistent.
    const explicitVat = !raw.taxRate && !ratePercent && raw.vatAmount !== undefined && raw.vatAmount !== ''
      ? Number(raw.vatAmount)
      : undefined;

    const line = computeLine({
      quantity,
      unitPrice,
      discount: raw.discount,
      vatRatePercent: ratePercent,
      vatAmount: explicitVat
    });

    const vatRecoverable = type === 'PURCHASE'
      ? (raw.vatRecoverable !== undefined
        ? Boolean(raw.vatRecoverable)
        : (rate?.inputRecoverable !== undefined ? Boolean(rate.inputRecoverable) : Boolean(settings.inputVatRecoverableDefault)))
      : undefined;

    prepared.push({
      product: product?._id,
      productName: String(raw.productName || product?.name || 'Invoice item').trim(),
      sku: String(raw.sku || product?.sku || '').trim(),
      description: String(raw.description || '').trim(),
      quantity: line.quantity,
      unit: String(raw.unit || product?.unit || 'piece').trim(),
      unitPrice: line.unitPrice,
      discount: line.discount,
      taxCategory: raw.taxCategory || rate?.category,
      taxRate: rate?._id,
      taxRatePercent: line.vatRatePercent,
      taxCode: String(raw.taxCode || rate?.code || '').trim(),
      taxableAmount: line.taxableAmount,
      vatAmount: line.vatAmount,
      lineTotal: line.lineTotal,
      ...(vatRecoverable !== undefined ? { vatRecoverable } : {}),
      extracted: Boolean(raw.extracted),
      extractionConfidence: Number(raw.extractionConfidence) || 0
    });
  }

  return prepared;
};

const computeTotals = (items) => {
  const subtotal = round2(items.reduce((s, i) => s + i.quantity * i.unitPrice, 0));
  const discountTotal = sum(items, 'discount');
  const taxableAmount = sum(items, 'taxableAmount');
  const vatAmount = sum(items, 'vatAmount');
  const totalAmount = sum(items, 'lineTotal');
  return { subtotal, discountTotal, taxableAmount, vatAmount, totalAmount };
};

const findDuplicates = async ({
  type,
  invoiceNumber,
  invoiceDate,
  tin,
  totalAmount,
  excludeId
}) => {
  const cfg = getTypeConfig(type);
  const normalized = normalizeInvoiceNumber(invoiceNumber);
  if (!normalized) return [];
  const date = roundDate(invoiceDate);
  const windowMs = 3 * 86400000;
  const filter = {
    normalizedInvoiceNumber: normalized,
    status: { $ne: 'VOID' },
    invoiceDate: { $gte: new Date(date.getTime() - windowMs), $lte: new Date(date.getTime() + windowMs) }
  };
  if (excludeId) filter._id = { $ne: excludeId };
  if (tin) {
    filter[cfg.partyTinField] = String(tin).trim();
  } else if (totalAmount !== undefined && totalAmount !== null) {
    filter.totalAmount = { $gte: Number(totalAmount) - 0.01, $lte: Number(totalAmount) + 0.01 };
  }
  return cfg.Model.find(filter)
    .select('invoiceNumber invoiceDate totalAmount status supplierName customerName createdAt')
    .limit(10)
    .lean();
};

const validateLink = async (type, payload, cfg) => {
  const linkId = payload[cfg.linkField];
  if (!linkId) return { linkId: undefined, relatedNumber: '' };
  if (type === 'PURCHASE') {
    const purchase = await Purchase.findById(linkId).select('purchaseNumber');
    if (!purchase) throw new ApiError(404, 'The selected purchase does not exist.');
    return { linkId: purchase._id, relatedNumber: purchase.purchaseNumber };
  }
  const sale = await Sale.findById(linkId).select('saleNumber');
  if (!sale) throw new ApiError(404, 'The selected sale does not exist.');
  return { linkId: sale._id, relatedNumber: sale.saleNumber };
};

const attachDocument = async ({ documentId, type, invoiceId }) => {
  if (!documentId) return undefined;
  const cfg = getTypeConfig(type);
  const document = await InvoiceDocument.findById(documentId);
  if (!document) throw new ApiError(404, 'Uploaded invoice document not found.');
  if (document.invoiceType !== type) {
    throw new ApiError(400, 'The uploaded document belongs to a different invoice type.');
  }
  if (document[cfg.documentField] && String(document[cfg.documentField]) !== String(invoiceId)) {
    throw new ApiError(409, 'This document is already linked to another invoice.');
  }
  document[cfg.documentField] = invoiceId;
  document.status = 'ATTACHED';
  await document.save();
  return {
    originalName: document.originalName,
    storedName: document.storedName,
    mimeType: document.mimeType,
    size: document.size,
    sha256: document.sha256,
    uploadedAt: document.createdAt
  };
};

const buildPartyFields = async (type, payload) => {
  const cfg = getTypeConfig(type);
  const partyId = payload[cfg.partyField];
  let party = null;
  if (partyId) {
    party = await cfg.partyModel.findById(partyId).select('name phone email').lean();
    if (!party) throw new ApiError(404, `Selected ${cfg.label.toLowerCase()} party does not exist.`);
  }
  const fields = {
    [cfg.partyField]: party?._id,
    [cfg.partyNameField]: String(payload[cfg.partyNameField] || party?.name || '').trim(),
    [cfg.partyTinField]: String(payload[cfg.partyTinField] || '').trim()
  };
  if (type === 'PURCHASE') {
    fields.supplierContactName = String(payload.supplierContactName || '').trim();
    fields.supplierPhone = String(payload.supplierPhone || party?.phone || '').trim();
    fields.supplierEmail = String(payload.supplierEmail || party?.email || '').trim();
  } else {
    fields.customerPhone = String(payload.customerPhone || party?.phone || '').trim();
    fields.customerEmail = String(payload.customerEmail || party?.email || '').trim();
  }
  if (!fields[cfg.partyNameField]) {
    throw new ApiError(400, `${cfg.label} invoice party name is required.`);
  }
  return fields;
};

const normalizePayment = ({ totalAmount, amountPaid, paymentStatus }) => {
  const total = round2(totalAmount);
  const paid = Math.min(Math.max(0, round2(amountPaid)), total);
  let status = paymentStatus;
  if (!status) {
    if (paid >= total && total > 0) status = 'PAID';
    else if (paid > 0) status = 'PARTIALLY_PAID';
    else status = 'UNPAID';
  }
  return { amountPaid: paid, paymentStatus: status };
};

const createInvoice = async ({ type, payload, user }) => {
  const cfg = getTypeConfig(type);
  const settings = await getSettings();
  const invoiceNumber = String(payload.invoiceNumber || '').trim();
  if (!invoiceNumber) throw new ApiError(400, 'EBM invoice number is required.');
  const invoiceDate = roundDate(payload.invoiceDate);

  const partyFields = await buildPartyFields(type, payload);
  const items = await prepareItems(payload.items, { type, settings, invoiceDate });
  const totals = computeTotals(items);
  const link = await validateLink(type, payload, cfg);
  const payment = normalizePayment({
    totalAmount: totals.totalAmount,
    amountPaid: payload.amountPaid,
    paymentStatus: payload.paymentStatus
  });

  // The EBM invoice number is issued by the taxpayer's EBM system, so it is
  // always entered by the administrator and never invented locally.
  const finalInvoiceNumber = invoiceNumber;

  const status = ['DRAFT', 'PENDING_REVIEW'].includes(payload.status) ? payload.status : 'PENDING_REVIEW';
  if (payload.allowDuplicate && !String(payload.duplicateReason || '').trim()) {
    throw new ApiError(400, 'A reason is required to register an acknowledged duplicate invoice.');
  }

  // Duplicate protection runs before anything is written. A possible duplicate
  // is never accepted silently: the client must confirm it with a reason.
  const duplicates = await findDuplicates({
    type,
    invoiceNumber: finalInvoiceNumber,
    invoiceDate,
    tin: partyFields[cfg.partyTinField],
    totalAmount: totals.totalAmount
  });
  if (duplicates.length && !payload.allowDuplicate) {
    const err = new ApiError(409, 'A possible duplicate EBM invoice was found. Review it and confirm that this is a legitimate separate invoice to continue.');
    err.duplicates = duplicates;
    throw err;
  }

  const doc = await cfg.Model.create({
    invoiceNumber: finalInvoiceNumber,
    invoiceDate,
    ...partyFields,
    currency: payload.currency || settings.currency || 'RWF',
    invoiceType: payload.invoiceType || (type === 'PURCHASE' ? 'PURCHASE' : 'SALE'),
    items,
    ...totals,
    ...payment,
    paymentMethod: payload.paymentMethod || 'CASH',
    [cfg.linkField]: link.linkId,
    [cfg.relatedNumberField]: link.relatedNumber,
    notes: String(payload.notes || '').trim(),
    status,
    source: payload.source === 'OCR' ? 'OCR' : 'MANUAL',
    duplicateStatus: payload.allowDuplicate && duplicates.length ? 'ACKNOWLEDGED' : 'NONE',
    duplicateOf: payload.allowDuplicate && duplicates.length ? (payload.duplicateOf || duplicates[0]?._id) : undefined,
    duplicateReason: payload.allowDuplicate && duplicates.length ? String(payload.duplicateReason).trim() : '',
    duplicateAcknowledgedBy: payload.allowDuplicate && duplicates.length ? user?._id : undefined,
    duplicateAcknowledgedAt: payload.allowDuplicate && duplicates.length ? new Date() : undefined,
    createdBy: user._id
  });

  if (payload.document) {
    const attachment = await attachDocument({ documentId: payload.document, type, invoiceId: doc._id });
    if (attachment) {
      doc.document = payload.document;
      doc.attachment = attachment;
      await doc.save();
    }
  }

  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.INVOICE_CREATE,
    entity: cfg.Model.modelName,
    entityId: doc._id,
    description: `${cfg.label} EBM invoice ${finalInvoiceNumber} registered (${totals.totalAmount} ${doc.currency})`,
    newValue: doc.toObject(),
    reason: payload.duplicateReason || ''
  });

  if (payload.allowDuplicate) {
    await logFinancialAction({
      user,
      action: FINANCIAL_ACTIONS.INVOICE_DUPLICATE_ACKNOWLEDGED,
      entity: cfg.Model.modelName,
      entityId: doc._id,
      description: `Possible duplicate invoice ${finalInvoiceNumber} acknowledged by administrator`,
      reason: payload.duplicateReason
    });
  }

  return populateInvoice(cfg.Model.findById(doc._id));
};

const updateInvoice = async ({ type, id, payload, user }) => {
  const cfg = getTypeConfig(type);
  const invoice = await cfg.Model.findById(id);
  if (!invoice) throw new ApiError(404, 'EBM invoice not found.');
  if (invoice.status === 'APPROVED') {
    throw new ApiError(400, 'Approved invoices cannot be edited. Void it and register a corrected invoice instead.');
  }
  if (invoice.status === 'VOID') throw new ApiError(400, 'Voided invoices cannot be edited.');
  const previous = invoice.toObject();
  const settings = await getSettings();

  if (payload.invoiceNumber && String(payload.invoiceNumber).trim() !== invoice.invoiceNumber) {
    const duplicates = await findDuplicates({
      type,
      invoiceNumber: payload.invoiceNumber,
      invoiceDate: payload.invoiceDate || invoice.invoiceDate,
      tin: payload[cfg.partyTinField] ?? invoice[cfg.partyTinField],
      totalAmount: invoice.totalAmount,
      excludeId: invoice._id
    });
    if (duplicates.length && !payload.allowDuplicate) {
      const err = new ApiError(409, 'A possible duplicate EBM invoice was found. Confirm that this is a legitimate separate invoice to continue.');
      err.duplicates = duplicates;
      throw err;
    }
    if (payload.allowDuplicate && !String(payload.duplicateReason || '').trim()) {
      throw new ApiError(400, 'A reason is required to keep a duplicate invoice number.');
    }
    invoice.duplicateStatus = duplicates.length ? 'ACKNOWLEDGED' : 'NONE';
    invoice.duplicateOf = duplicates[0]?._id;
    invoice.duplicateReason = payload.duplicateReason || '';
    invoice.duplicateAcknowledgedBy = duplicates.length ? user?._id : undefined;
    invoice.duplicateAcknowledgedAt = duplicates.length ? new Date() : undefined;
  }

  if (payload.invoiceDate !== undefined) invoice.invoiceDate = roundDate(payload.invoiceDate);
  if (payload.currency !== undefined) invoice.currency = payload.currency;
  if (payload.invoiceType !== undefined) invoice.invoiceType = payload.invoiceType;
  if (payload.notes !== undefined) invoice.notes = String(payload.notes || '').trim();
  if (payload.status !== undefined && ['DRAFT', 'PENDING_REVIEW'].includes(payload.status)) {
    invoice.status = payload.status;
  }
  if (payload.source !== undefined) invoice.source = payload.source === 'OCR' ? 'OCR' : 'MANUAL';

  const partyFields = await buildPartyFields(type, { ...previous, ...payload });
  Object.assign(invoice, partyFields);

  if (payload.items) {
    const items = await prepareItems(payload.items, {
      type,
      settings,
      invoiceDate: payload.invoiceDate ? roundDate(payload.invoiceDate) : invoice.invoiceDate
    });
    invoice.items = items;
    Object.assign(invoice, computeTotals(items));
  }

  if (payload.amountPaid !== undefined || payload.paymentStatus !== undefined || payload.paymentMethod !== undefined) {
    const payment = normalizePayment({
      totalAmount: invoice.totalAmount,
      amountPaid: payload.amountPaid !== undefined ? payload.amountPaid : invoice.amountPaid,
      paymentStatus: payload.paymentStatus
    });
    invoice.amountPaid = payment.amountPaid;
    invoice.paymentStatus = payment.paymentStatus;
  }
  if (payload.paymentMethod !== undefined) invoice.paymentMethod = payload.paymentMethod;

  if (payload[cfg.linkField] !== undefined || payload[cfg.relatedNumberField] !== undefined) {
    const link = await validateLink(type, payload, cfg);
    invoice[cfg.linkField] = link.linkId;
    invoice[cfg.relatedNumberField] = link.relatedNumber;
  }

  await invoice.save();

  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.INVOICE_UPDATE,
    entity: cfg.Model.modelName,
    entityId: invoice._id,
    description: `EBM invoice ${invoice.invoiceNumber} updated`,
    previousValue: previous,
    newValue: invoice.toObject(),
    reason: payload.reason || ''
  });

  return populateInvoice(cfg.Model.findById(invoice._id));
};

const approveInvoice = async ({ type, id, user }) => {
  const cfg = getTypeConfig(type);
  const invoice = await cfg.Model.findById(id);
  if (!invoice) throw new ApiError(404, 'EBM invoice not found.');
  if (invoice.status === 'VOID') throw new ApiError(400, 'Voided invoices cannot be approved.');
  if (invoice.status === 'APPROVED') return populateInvoice(cfg.Model.findById(invoice._id));
  if (!invoice.items?.length) throw new ApiError(400, 'Cannot approve an invoice without items.');
  if (invoice.duplicateStatus === 'SUSPECTED') {
    throw new ApiError(400, 'This invoice is flagged as a possible duplicate. Review and acknowledge it before approval.');
  }
  const previous = invoice.toObject();
  invoice.status = 'APPROVED';
  invoice.approvedBy = user._id;
  invoice.approvedAt = new Date();
  await invoice.save();

  if (invoice.document) {
    await InvoiceDocument.findByIdAndUpdate(invoice.document, {
      status: 'REVIEWED',
      reviewedBy: user._id,
      reviewedAt: new Date()
    });
  }

  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.INVOICE_APPROVE,
    entity: cfg.Model.modelName,
    entityId: invoice._id,
    description: `EBM invoice ${invoice.invoiceNumber} approved`,
    previousValue: { status: previous.status },
    newValue: { status: invoice.status },
    reason: ''
  });

  return populateInvoice(cfg.Model.findById(invoice._id));
};

const voidInvoice = async ({ type, id, reason, user }) => {
  const cfg = getTypeConfig(type);
  if (!String(reason || '').trim()) throw new ApiError(400, 'A void reason is required.');
  const invoice = await cfg.Model.findById(id);
  if (!invoice) throw new ApiError(404, 'EBM invoice not found.');
  if (invoice.status === 'VOID') throw new ApiError(400, 'This invoice is already void.');
  const previous = invoice.toObject();
  invoice.status = 'VOID';
  invoice.voidedBy = user._id;
  invoice.voidedAt = new Date();
  invoice.voidReason = String(reason).trim();
  invoice.reconciliationStatus = 'VOID';
  await invoice.save();

  const InvoiceReconciliation = require('../models/InvoiceReconciliation');
  await InvoiceReconciliation.updateMany(
    type === 'PURCHASE' ? { purchaseInvoice: invoice._id } : { salesInvoice: invoice._id },
    { $set: { status: 'VOID' } }
  );

  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.INVOICE_VOID,
    entity: cfg.Model.modelName,
    entityId: invoice._id,
    description: `EBM invoice ${invoice.invoiceNumber} voided`,
    previousValue: { status: previous.status, totalAmount: previous.totalAmount },
    newValue: { status: invoice.status, voidReason: invoice.voidReason },
    reason: invoice.voidReason
  });

  return populateInvoice(cfg.Model.findById(invoice._id));
};

const listInvoices = async ({ type, query }) => {
  const cfg = getTypeConfig(type);
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Number(query.limit) || 20);
  const filter = {};

  if (query.search?.trim()) {
    const s = new RegExp(query.search.trim(), 'i');
    filter.$or = [
      { invoiceNumber: s },
      { [cfg.partyNameField]: s },
      { [cfg.partyTinField]: s }
    ];
  }
  if (query.status && query.status !== 'ALL') filter.status = query.status;
  if (query.reconciliationStatus && query.reconciliationStatus !== 'ALL') {
    filter.reconciliationStatus = query.reconciliationStatus;
  }
  if (query.paymentStatus && query.paymentStatus !== 'ALL') filter.paymentStatus = query.paymentStatus;
  if (query.source && query.source !== 'ALL') filter.source = query.source;
  if (query.duplicate === 'true') filter.duplicateStatus = { $ne: 'NONE' };
  if (query[cfg.partyField]) filter[cfg.partyField] = query[cfg.partyField];
  if (query.from || query.to) {
    filter.invoiceDate = {};
    if (query.from) filter.invoiceDate.$gte = new Date(query.from);
    if (query.to) filter.invoiceDate.$lte = new Date(`${query.to}T23:59:59.999Z`);
  }
  if (query.unmatched === 'true') {
    filter.status = 'APPROVED';
    filter.reconciliationStatus = { $in: ['UNRECONCILED', 'PENDING_REVIEW', 'MISMATCH', 'PARTIALLY_MATCHED'] };
  }

  const [invoices, total] = await Promise.all([
    populateInvoice(
      cfg.Model.find(filter)
        .select('-attachment.data')
        .sort({ invoiceDate: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
    ),
    cfg.Model.countDocuments(filter)
  ]);

  const statusAgg = await cfg.Model.aggregate([
    { $group: { _id: '$status', count: { $sum: 1 }, total: { $sum: '$totalAmount' } } }
  ]);
  const summary = statusAgg.reduce(
    (acc, row) => {
      acc[row._id] = { count: row.count, total: round2(row.total) };
      return acc;
    },
    {}
  );

  return { invoices, total, page, pages: Math.ceil(total / limit) || 1, summary };
};

const getInvoice = async ({ type, id }) => {
  const cfg = getTypeConfig(type);
  const invoice = await populateInvoice(cfg.Model.findById(id));
  if (!invoice) throw new ApiError(404, 'EBM invoice not found.');
  const InvoiceReconciliation = require('../models/InvoiceReconciliation');
  const reconciliation = await InvoiceReconciliation.findOne(
    type === 'PURCHASE' ? { purchaseInvoice: invoice._id } : { salesInvoice: invoice._id }
  ).sort({ updatedAt: -1 });
  return { invoice, reconciliation };
};

const linkInvoiceToTransaction = async ({ type, id, transactionId, user }) => {
  const cfg = getTypeConfig(type);
  const invoice = await cfg.Model.findById(id);
  if (!invoice) throw new ApiError(404, 'EBM invoice not found.');
  if (invoice.status === 'VOID') throw new ApiError(400, 'Voided invoices cannot be linked.');
  const previous = invoice.toObject();
  const link = await validateLink(type, { [cfg.linkField]: transactionId }, cfg);
  invoice[cfg.linkField] = link.linkId;
  invoice[cfg.relatedNumberField] = link.relatedNumber;
  await invoice.save();
  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.INVOICE_UPDATE,
    entity: cfg.Model.modelName,
    entityId: invoice._id,
    description: `EBM invoice ${invoice.invoiceNumber} linked to ${link.relatedNumber}`,
    previousValue: { [cfg.linkField]: previous[cfg.linkField] },
    newValue: { [cfg.linkField]: link.linkId }
  });
  return getInvoice({ type, id: invoice._id });
};

module.exports = {
  TYPES,
  getTypeConfig,
  findDuplicates,
  createInvoice,
  updateInvoice,
  approveInvoice,
  voidInvoice,
  listInvoices,
  getInvoice,
  linkInvoiceToTransaction,
  populateInvoice,
  prepareItems,
  computeTotals
};
