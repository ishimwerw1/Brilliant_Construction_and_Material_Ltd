const PurchaseEbmInvoice = require('../models/PurchaseEbmInvoice');
const SalesEbmInvoice = require('../models/SalesEbmInvoice');
const InvoiceReconciliation = require('../models/InvoiceReconciliation');
const FinancialEntry = require('../models/FinancialEntry');
const FinancialAuditLog = require('../models/FinancialAuditLog');
const { computeProfitLoss, computeVatAnalysis, rangeFromQuery } = require('./profitLossService');
const { buildCostingAnalysis } = require('./costingService');
const { getSettings } = require('./financialSettingsService');
const { round2 } = require('../utils/money');
const { createTablePdf } = require('../utils/pdfGenerator');

const fmtDate = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '');
const label = (value) => String(value || '').replace(/_/g, ' ');

const periodMeta = (from, to) => `${from || 'Beginning'} to ${to || 'Today'}`;

const invoiceFilter = (from, to, extra = {}) => {
  const range = rangeFromQuery({ from, to });
  const filter = { ...extra };
  if (range.start || range.end) {
    filter.invoiceDate = {};
    if (range.start) filter.invoiceDate.$gte = range.start;
    if (range.end) filter.invoiceDate.$lte = range.end;
  }
  return filter;
};

// ---------------------------------------------------------------------------
// Report builders. Each returns { title, subtitle, meta, sections, pdf }
// ---------------------------------------------------------------------------
const buildProfitLossReport = async ({ from, to, granularity = 'MONTH' }) => {
  const pl = await computeProfitLoss({ from, to });
  const settings = await getSettings();
  const statement = [
    { line: 'Gross Sales', amount: pl.revenue.grossSales, section: 'Revenue' },
    { line: 'Less: Item Discounts', amount: -pl.revenue.itemDiscounts, section: 'Revenue' },
    { line: 'Less: Invoice Discounts', amount: -pl.revenue.invoiceDiscounts, section: 'Revenue' },
    { line: 'Less: Sales Returns / Cancellations', amount: -pl.revenue.salesReturns, section: 'Revenue' },
    { line: 'Net Sales', amount: pl.revenue.netSales, section: 'Revenue', bold: true },
    { line: `Cost of Goods Sold (${pl.costingMethod})`, amount: -pl.cogs.costOfGoodsSold, section: 'Cost of sales' },
    { line: 'Gross Profit', amount: pl.profitability.grossProfit, section: 'Profit', bold: true },
    { line: 'Operating Expenses', amount: -pl.profitability.operatingExpenses, section: 'Operating' },
    { line: 'Operating Profit', amount: pl.profitability.operatingProfit, section: 'Profit', bold: true },
    { line: 'Other Income', amount: pl.profitability.otherIncome, section: 'Other' },
    { line: 'Other Expenses', amount: -pl.profitability.otherExpenses, section: 'Other' },
    { line: 'Net Profit Before Tax', amount: pl.profitability.netProfitBeforeTax, section: 'Profit', bold: true },
    { line: `Estimated Income Tax${pl.profitability.incomeTaxEnabled ? ` (${pl.profitability.incomeTaxRatePercent}%)` : ' (not enabled)'}`, amount: -pl.profitability.estimatedTax, section: 'Tax' },
    { line: 'Net Profit After Tax', amount: pl.profitability.netProfitAfterTax, section: 'Profit', bold: true }
  ];

  // Period comparison table, using the same P&L engine for each bucket.
  const rows = [];
  const start = from ? new Date(`${from}T00:00:00.000Z`) : new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
  const end = to ? new Date(`${to}T00:00:00.000Z`) : new Date();
  const mode = ['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR'].includes(String(granularity).toUpperCase())
    ? String(granularity).toUpperCase()
    : 'MONTH';
  const cursor = new Date(start);
  const pushBucket = async (bucketStart, bucketEnd) => {
    const bucketPl = await computeProfitLoss({
      from: bucketStart.toISOString().slice(0, 10),
      to: bucketEnd.toISOString().slice(0, 10)
    });
    rows.push({
      period: mode === 'DAY'
        ? fmtDate(bucketStart)
        : mode === 'YEAR'
          ? String(bucketStart.getUTCFullYear())
          : mode === 'QUARTER'
            ? `${bucketStart.getUTCFullYear()} Q${Math.floor(bucketStart.getUTCMonth() / 3) + 1}`
            : `${bucketStart.getUTCFullYear()}-${String(bucketStart.getUTCMonth() + 1).padStart(2, '0')}`,
      grossSales: bucketPl.revenue.grossSales,
      discounts: bucketPl.revenue.totalDiscounts,
      returns: bucketPl.revenue.salesReturns,
      netSales: bucketPl.revenue.netSales,
      cogs: bucketPl.cogs.costOfGoodsSold,
      grossProfit: bucketPl.profitability.grossProfit,
      expenses: bucketPl.profitability.operatingExpenses,
      netProfit: bucketPl.profitability.netProfitAfterTax
    });
  };

  while (cursor <= end && rows.length < 400) {
    if (mode === 'DAY') {
      await pushBucket(new Date(cursor), new Date(cursor));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    } else if (mode === 'WEEK') {
      const next = new Date(cursor);
      next.setUTCDate(next.getUTCDate() + 6);
      await pushBucket(new Date(cursor), next > end ? new Date(end) : next);
      cursor.setUTCDate(cursor.getUTCDate() + 7);
    } else if (mode === 'MONTH') {
      const next = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
      await pushBucket(new Date(cursor), next > end ? new Date(end) : next);
      cursor.setUTCMonth(cursor.getUTCMonth() + 1, 1);
    } else if (mode === 'QUARTER') {
      const quarterStartMonth = Math.floor(cursor.getUTCMonth() / 3) * 3;
      const next = new Date(Date.UTC(cursor.getUTCFullYear(), quarterStartMonth + 3, 0));
      await pushBucket(new Date(cursor), next > end ? new Date(end) : next);
      cursor.setUTCMonth(quarterStartMonth + 3, 1);
    } else {
      const next = new Date(Date.UTC(cursor.getUTCFullYear(), 11, 31));
      await pushBucket(new Date(cursor), next > end ? new Date(end) : next);
      cursor.setUTCFullYear(cursor.getUTCFullYear() + 1, 0, 1);
    }
  }

  const costColumns = [
    { key: 'period', label: 'Period' },
    { key: 'grossSales', label: 'Gross Sales', type: 'money', align: 'right' },
    { key: 'discounts', label: 'Discounts', type: 'money', align: 'right' },
    { key: 'returns', label: 'Returns', type: 'money', align: 'right' },
    { key: 'netSales', label: 'Net Sales', type: 'money', align: 'right' },
    { key: 'cogs', label: 'COGS', type: 'money', align: 'right' },
    { key: 'grossProfit', label: 'Gross Profit', type: 'money', align: 'right' },
    { key: 'expenses', label: 'Expenses', type: 'money', align: 'right' },
    { key: 'netProfit', label: 'Net Profit', type: 'money', align: 'right' }
  ];
  const totals = rows.reduce((acc, row) => {
    for (const key of ['grossSales', 'discounts', 'returns', 'netSales', 'cogs', 'grossProfit', 'expenses', 'netProfit']) {
      acc[key] = round2((acc[key] || 0) + Number(row[key] || 0));
    }
    return acc;
  }, { period: 'TOTAL' });

  return {
    title: 'Profit & Loss Analysis',
    subtitle: `${periodMeta(from, to)} · Costing method: ${pl.costingMethod}`,
    meta: `Currency: ${settings.currency} · Granularity: ${mode} · VAT enabled: ${settings.vatEnabled ? 'Yes' : 'No'}`,
    currency: settings.currency,
    rows,
    columns: costColumns,
    totals,
    sections: [
      {
        name: 'P&L Statement',
        columns: [
          { key: 'section', label: 'Section' },
          { key: 'line', label: 'Line', width: 34 },
          { key: 'amount', label: 'Amount', type: 'money', align: 'right' }
        ],
        rows: statement.map((s) => ({ ...s, boldText: s.bold ? 'YES' : '' })),
        totals: { line: 'Net Profit After Tax', amount: pl.profitability.netProfitAfterTax }
      },
      { name: `P&L by ${mode}`, columns: costColumns, rows, totals }
    ],
    pdf: {
      columns: [
        { key: 'line', label: 'Line', width: 46 },
        { key: 'amount', label: 'Amount', type: 'money', align: 'right', width: 22 }
      ],
      rows: statement,
      totals: { line: 'Net Profit After Tax', amount: pl.profitability.netProfitAfterTax }
    },
    data: { profitLoss: pl, statement }
  };
};

const buildEbmReport = async ({ type, from, to, status = 'ALL' }) => {
  const isPurchase = type === 'PURCHASE';
  const Model = isPurchase ? PurchaseEbmInvoice : SalesEbmInvoice;
  const extra = {};
  if (status && status !== 'ALL') extra.status = status;
  const invoices = await Model.find(invoiceFilter(from, to, extra))
    .sort({ invoiceDate: 1, invoiceNumber: 1 })
    .populate('supplier', 'name')
    .populate('customer', 'name')
    .lean();

  const rows = invoices.map((inv) => ({
    invoiceNumber: inv.invoiceNumber,
    invoiceDate: fmtDate(inv.invoiceDate),
    party: isPurchase ? inv.supplierName : inv.customerName,
    tin: isPurchase ? inv.supplierTin : inv.customerTin,
    taxableAmount: round2(inv.taxableAmount),
    vatAmount: round2(inv.vatAmount),
    totalAmount: round2(inv.totalAmount),
    paymentStatus: inv.paymentStatus,
    status: inv.status,
    reconciliationStatus: inv.reconciliationStatus,
    source: inv.source
  }));

  const columns = [
    { key: 'invoiceNumber', label: 'Invoice No.', width: 16 },
    { key: 'invoiceDate', label: 'Date', width: 12 },
    { key: 'party', label: isPurchase ? 'Supplier' : 'Customer', width: 22 },
    { key: 'tin', label: 'TIN', width: 12 },
    { key: 'taxableAmount', label: 'Taxable', type: 'money', align: 'right' },
    { key: 'vatAmount', label: 'VAT', type: 'money', align: 'right' },
    { key: 'totalAmount', label: 'Total', type: 'money', align: 'right' },
    { key: 'status', label: 'Status', width: 11 },
    { key: 'reconciliationStatus', label: 'Reconciliation', width: 16 }
  ];

  const totals = {
    invoiceNumber: 'TOTAL',
    taxableAmount: round2(rows.reduce((s, r) => s + r.taxableAmount, 0)),
    vatAmount: round2(rows.reduce((s, r) => s + r.vatAmount, 0)),
    totalAmount: round2(rows.reduce((s, r) => s + r.totalAmount, 0))
  };

  return {
    title: `${isPurchase ? 'Purchase' : 'Sales'} EBM Invoices`,
    subtitle: periodMeta(from, to),
    meta: `${rows.length} invoice(s) · Status filter: ${status}`,
    rows,
    columns,
    totals,
    sections: [{ name: `${isPurchase ? 'Purchase' : 'Sales'} EBM`, columns, rows, totals }],
    pdf: { columns, rows, totals },
    data: { invoices: rows }
  };
};

const buildVatReport = async ({ from, to }) => {
  const vat = await computeVatAnalysis({ from, to });
  const summary = [
    { line: 'Output VAT (sales)', amount: vat.outputVat },
    { line: 'Input VAT (purchases)', amount: vat.inputVat },
    { line: 'Recoverable input VAT', amount: -vat.recoverableInputVat },
    { line: 'Non-recoverable input VAT', amount: vat.nonRecoverableInputVat },
    { line: `Net VAT position (${vat.positionLabel})`, amount: vat.netVatPosition }
  ];
  const invoiceRows = [
    ...vat.salesInvoices.map((i) => ({
      kind: 'SALES',
      invoiceNumber: i.invoiceNumber,
      invoiceDate: fmtDate(i.invoiceDate),
      party: i.party,
      tin: i.tin,
      taxableAmount: round2(i.taxableAmount),
      vatAmount: round2(i.vatAmount),
      totalAmount: round2(i.totalAmount),
      reconciliationStatus: i.reconciliationStatus
    })),
    ...vat.purchaseInvoices.map((i) => ({
      kind: 'PURCHASE',
      invoiceNumber: i.invoiceNumber,
      invoiceDate: fmtDate(i.invoiceDate),
      party: i.party,
      tin: i.tin,
      taxableAmount: round2(i.taxableAmount),
      vatAmount: round2(i.vatAmount),
      totalAmount: round2(i.totalAmount),
      reconciliationStatus: i.reconciliationStatus
    }))
  ];
  const columns = [
    { key: 'kind', label: 'Type', width: 10 },
    { key: 'invoiceNumber', label: 'Invoice No.', width: 16 },
    { key: 'invoiceDate', label: 'Date', width: 12 },
    { key: 'party', label: 'Party', width: 22 },
    { key: 'tin', label: 'TIN', width: 12 },
    { key: 'taxableAmount', label: 'Taxable', type: 'money', align: 'right' },
    { key: 'vatAmount', label: 'VAT', type: 'money', align: 'right' },
    { key: 'totalAmount', label: 'Total', type: 'money', align: 'right' }
  ];
  const totals = {
    kind: 'TOTAL',
    taxableAmount: round2(invoiceRows.reduce((s, r) => s + r.taxableAmount, 0)),
    vatAmount: round2(invoiceRows.reduce((s, r) => s + r.vatAmount, 0)),
    totalAmount: round2(invoiceRows.reduce((s, r) => s + r.totalAmount, 0))
  };

  return {
    title: 'VAT & Tax Analysis',
    subtitle: periodMeta(from, to),
    meta: `Tax registered: ${vat.taxRegistered ? 'Yes' : 'No'} · VAT enabled: ${vat.vatEnabled ? 'Yes' : 'No'} · Internal calculation only`,
    rows: invoiceRows,
    columns,
    totals,
    sections: [
      {
        name: 'VAT Summary',
        columns: [
          { key: 'line', label: 'Line', width: 40 },
          { key: 'amount', label: 'Amount', type: 'money', align: 'right' }
        ],
        rows: summary,
        totals: { line: 'Net VAT Position', amount: vat.netVatPosition }
      },
      { name: 'VAT Invoices', columns, rows: invoiceRows, totals }
    ],
    pdf: {
      columns: [
        { key: 'line', label: 'Line', width: 46 },
        { key: 'amount', label: 'Amount', type: 'money', align: 'right', width: 22 }
      ],
      rows: summary,
      totals: { line: 'Net VAT Position', amount: vat.netVatPosition }
    },
    data: vat
  };
};

const buildUnmatchedReport = async ({ from, to }) => {
  const range = rangeFromQuery({ from, to });
  const dateFilter = {};
  if (range.start || range.end) {
    dateFilter.invoiceDate = {};
    if (range.start) dateFilter.invoiceDate.$gte = range.start;
    if (range.end) dateFilter.invoiceDate.$lte = range.end;
  }
  const statuses = ['UNRECONCILED', 'UNMATCHED', 'PENDING_REVIEW', 'MISMATCH', 'PARTIALLY_MATCHED'];
  const [purchases, sales] = await Promise.all([
    PurchaseEbmInvoice.find({ ...dateFilter, status: 'APPROVED', reconciliationStatus: { $in: statuses } })
      .select('invoiceNumber invoiceDate supplierName supplierTin totalAmount reconciliationStatus')
      .lean(),
    SalesEbmInvoice.find({ ...dateFilter, status: 'APPROVED', reconciliationStatus: { $in: statuses } })
      .select('invoiceNumber invoiceDate customerName customerTin totalAmount reconciliationStatus')
      .lean()
  ]);
  const rows = [
    ...purchases.map((i) => ({
      type: 'PURCHASE',
      invoiceNumber: i.invoiceNumber,
      invoiceDate: fmtDate(i.invoiceDate),
      party: i.supplierName,
      tin: i.supplierTin,
      totalAmount: round2(i.totalAmount),
      reconciliationStatus: i.reconciliationStatus
    })),
    ...sales.map((i) => ({
      type: 'SALES',
      invoiceNumber: i.invoiceNumber,
      invoiceDate: fmtDate(i.invoiceDate),
      party: i.customerName,
      tin: i.customerTin,
      totalAmount: round2(i.totalAmount),
      reconciliationStatus: i.reconciliationStatus
    }))
  ].sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate));

  const columns = [
    { key: 'type', label: 'Type', width: 10 },
    { key: 'invoiceNumber', label: 'Invoice No.', width: 16 },
    { key: 'invoiceDate', label: 'Date', width: 12 },
    { key: 'party', label: 'Party', width: 24 },
    { key: 'tin', label: 'TIN', width: 12 },
    { key: 'totalAmount', label: 'Total', type: 'money', align: 'right' },
    { key: 'reconciliationStatus', label: 'Status', width: 18 }
  ];
  const totals = { type: 'TOTAL', totalAmount: round2(rows.reduce((s, r) => s + r.totalAmount, 0)) };

  return {
    title: 'Unmatched / Unreconciled EBM Invoices',
    subtitle: periodMeta(from, to),
    meta: `${rows.length} invoice(s) need attention`,
    rows,
    columns,
    totals,
    sections: [{ name: 'Unmatched Invoices', columns, rows, totals }],
    pdf: { columns, rows, totals },
    data: { invoices: rows }
  };
};

const buildReconciliationReport = async ({ from, to }) => {
  const range = rangeFromQuery({ from, to });
  const filter = {};
  if (range.start || range.end) {
    filter.updatedAt = {};
    if (range.start) filter.updatedAt.$gte = range.start;
    if (range.end) filter.updatedAt.$lte = range.end;
  }
  const records = await InvoiceReconciliation.find(filter)
    .populate('purchaseInvoice', 'invoiceNumber supplierName totalAmount')
    .populate('salesInvoice', 'invoiceNumber customerName totalAmount')
    .populate('transaction', 'purchaseNumber saleNumber totalAmount total')
    .sort({ updatedAt: -1 })
    .lean();

  const rows = records.map((r) => ({
    invoiceType: r.invoiceType,
    invoiceNumber: r.invoiceNumber,
    transactionNumber: r.transactionNumber || '-',
    status: r.status,
    method: r.method,
    score: round2(r.score),
    discrepancies: (r.discrepancies || []).length,
    resolved: r.resolved ? 'YES' : 'NO',
    matchedAt: fmtDate(r.matchedAt)
  }));
  const columns = [
    { key: 'invoiceType', label: 'Type', width: 10 },
    { key: 'invoiceNumber', label: 'EBM Invoice', width: 18 },
    { key: 'transactionNumber', label: 'Linked Transaction', width: 18 },
    { key: 'status', label: 'Status', width: 16 },
    { key: 'method', label: 'Method', width: 9 },
    { key: 'score', label: 'Score', type: 'number', align: 'right', width: 8 },
    { key: 'discrepancies', label: 'Issues', type: 'number', align: 'right', width: 8 },
    { key: 'resolved', label: 'Resolved', width: 9 },
    { key: 'matchedAt', label: 'Updated', width: 12 }
  ];
  const summary = ['MATCHED', 'PARTIALLY_MATCHED', 'UNRECONCILED', 'UNMATCHED', 'MISMATCH', 'PENDING_REVIEW', 'VOID'].map((status) => ({
    status,
    count: records.filter((r) => r.status === status).length
  }));

  return {
    title: 'Invoice Reconciliation Report',
    subtitle: periodMeta(from, to),
    meta: `${records.length} reconciliation record(s)`,
    rows,
    columns,
    totals: { invoiceType: 'TOTAL', discrepancies: rows.reduce((s, r) => s + r.discrepancies, 0) },
    sections: [
      {
        name: 'Reconciliation Summary',
        columns: [
          { key: 'status', label: 'Status' },
          { key: 'count', label: 'Records', type: 'number', align: 'right' }
        ],
        rows: summary,
        totals: { status: 'TOTAL', count: records.length }
      },
      { name: 'Reconciliation Records', columns, rows, totals: {} }
    ],
    pdf: { columns, rows, totals: {} },
    data: { reconciliations: rows, summary }
  };
};

const buildInventoryValuationReport = async ({ from, to }) => {
  const settings = await getSettings();
  const costing = await buildCostingAnalysis({
    method: settings.costingMethod,
    from,
    to
  });
  const rows = costing.products
    .filter((p) => p.soldQty > 0 || p.remainingQty !== 0)
    .map((p) => ({
      name: p.name,
      sku: p.sku,
      unit: p.unit,
      soldQty: round2(p.soldQty),
      soldCost: round2(p.soldCost),
      remainingQty: round2(p.remainingQty),
      remainingCost: round2(p.remainingCost),
      unmatchedSoldQty: round2(p.unmatchedSoldQty)
    }))
    .sort((a, b) => b.remainingCost - a.remainingCost);

  const columns = [
    { key: 'name', label: 'Product', width: 26 },
    { key: 'sku', label: 'SKU', width: 12 },
    { key: 'soldQty', label: 'Sold Qty', type: 'number', align: 'right' },
    { key: 'soldCost', label: 'Sold Cost (COGS)', type: 'money', align: 'right' },
    { key: 'remainingQty', label: 'Unsold Qty', type: 'number', align: 'right' },
    { key: 'remainingCost', label: 'Inventory Value', type: 'money', align: 'right' },
    { key: 'unmatchedSoldQty', label: 'No-batch Qty', type: 'number', align: 'right' }
  ];
  const totals = {
    name: 'TOTAL',
    soldQty: round2(rows.reduce((s, r) => s + r.soldQty, 0)),
    soldCost: round2(rows.reduce((s, r) => s + r.soldCost, 0)),
    remainingQty: round2(rows.reduce((s, r) => s + r.remainingQty, 0)),
    remainingCost: round2(rows.reduce((s, r) => s + r.remainingCost, 0)),
    unmatchedSoldQty: round2(rows.reduce((s, r) => s + r.unmatchedSoldQty, 0))
  };

  return {
    title: 'Inventory Valuation',
    subtitle: `${periodMeta(from, to)} · Method: ${settings.costingMethod}`,
    meta: `Unsold inventory remains an asset; only sold units are included in COGS.`,
    rows,
    columns,
    totals,
    sections: [{ name: 'Inventory Valuation', columns, rows, totals }],
    pdf: { columns, rows, totals },
    data: { products: rows, method: settings.costingMethod }
  };
};

const buildOtherEntriesReport = async ({ from, to }) => {
  const range = rangeFromQuery({ from, to });
  const filter = {};
  if (range.start || range.end) {
    filter.date = {};
    if (range.start) filter.date.$gte = range.start;
    if (range.end) filter.date.$lte = range.end;
  }
  const entries = await FinancialEntry.find(filter).sort({ date: -1 }).lean();
  const rows = entries.map((e) => ({
    date: fmtDate(e.date),
    type: e.type,
    category: e.category,
    amount: round2(e.amount),
    description: e.description
  }));
  const columns = [
    { key: 'date', label: 'Date', width: 12 },
    { key: 'type', label: 'Type', width: 10 },
    { key: 'category', label: 'Category', width: 18 },
    { key: 'amount', label: 'Amount', type: 'money', align: 'right' },
    { key: 'description', label: 'Description', width: 36 }
  ];
  const totals = {
    date: 'TOTAL',
    amount: round2(entries.reduce((s, e) => s + (e.type === 'INCOME' ? e.amount : -e.amount), 0))
  };
  return {
    title: 'Other Income & Expenses',
    subtitle: periodMeta(from, to),
    meta: `${entries.length} entry(ies)`,
    rows,
    columns,
    totals,
    sections: [{ name: 'Other Income & Expenses', columns, rows, totals }],
    pdf: { columns, rows, totals },
    data: { entries: rows }
  };
};

const buildAuditReport = async ({ from, to }) => {
  const range = rangeFromQuery({ from, to });
  const filter = {};
  if (range.start || range.end) {
    filter.createdAt = {};
    if (range.start) filter.createdAt.$gte = range.start;
    if (range.end) filter.createdAt.$lte = range.end;
  }
  const logs = await FinancialAuditLog.find(filter).sort({ createdAt: -1 }).limit(2000).lean();
  const rows = logs.map((l) => ({
    date: new Date(l.createdAt).toLocaleString('en-GB'),
    user: l.userName,
    action: label(l.action),
    entity: l.entity,
    description: l.description,
    reason: l.reason
  }));
  const columns = [
    { key: 'date', label: 'Date', width: 16 },
    { key: 'user', label: 'User', width: 14 },
    { key: 'action', label: 'Action', width: 18 },
    { key: 'entity', label: 'Entity', width: 14 },
    { key: 'description', label: 'Description', width: 34 },
    { key: 'reason', label: 'Reason', width: 20 }
  ];
  return {
    title: 'Financial Audit Trail',
    subtitle: periodMeta(from, to),
    meta: `${rows.length} action(s)`,
    rows,
    columns,
    totals: { date: 'TOTAL', description: `${rows.length} actions` },
    sections: [{ name: 'Audit Trail', columns, rows, totals: {} }],
    pdf: { columns, rows, totals: {} },
    data: { logs: rows }
  };
};

const REPORT_BUILDERS = {
  'profit-loss': buildProfitLossReport,
  'purchase-ebm': (opts) => buildEbmReport({ ...opts, type: 'PURCHASE' }),
  'sales-ebm': (opts) => buildEbmReport({ ...opts, type: 'SALES' }),
  vat: buildVatReport,
  unmatched: buildUnmatchedReport,
  reconciliation: buildReconciliationReport,
  'inventory-valuation': buildInventoryValuationReport,
  'other-entries': buildOtherEntriesReport,
  audit: buildAuditReport
};

const buildReport = async ({ report, from, to, granularity, status }) => {
  const builder = REPORT_BUILDERS[report];
  if (!builder) {
    const ApiError = require('../utils/ApiError');
    throw new ApiError(400, `Unknown financial report: ${report}`);
  }
  return builder({ from, to, granularity, status });
};

// ---------------------------------------------------------------------------
// Export builders
// ---------------------------------------------------------------------------
const xmlEscape = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const safeSheetName = (name, index) => {
  const cleaned = String(name || `Sheet ${index + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
  return cleaned || `Sheet ${index + 1}`;
};

const buildExcel = (dataset) => {
  const sections = dataset.sections && dataset.sections.length
    ? dataset.sections
    : [{ name: dataset.title, columns: dataset.columns, rows: dataset.rows, totals: dataset.totals }];

  const worksheets = sections.map((section, index) => {
    const rows = [];
    rows.push(`<Row><Cell ss:StyleID="title"><Data ss:Type="String">${xmlEscape(section.name || dataset.title)}</Data></Cell></Row>`);
    rows.push(`<Row><Cell ss:StyleID="meta"><Data ss:Type="String">${xmlEscape(dataset.subtitle)}</Data></Cell></Row>`);
    rows.push(`<Row><Cell ss:StyleID="meta"><Data ss:Type="String">${xmlEscape(dataset.meta)}</Data></Cell></Row>`);
    rows.push('<Row/>');
    rows.push(`<Row>${section.columns.map((c) => `<Cell ss:StyleID="header"><Data ss:Type="String">${xmlEscape(c.label)}</Data></Cell>`).join('')}</Row>`);
    for (const row of section.rows || []) {
      const cells = section.columns.map((c) => {
        const raw = row[c.key];
        const isNumber = c.type === 'money' || c.type === 'number' || typeof raw === 'number';
        const text = raw === null || raw === undefined ? '' : raw;
        return `<Cell${isNumber ? ' ss:StyleID="number"' : ''}><Data ss:Type="${isNumber && text !== '' ? 'Number' : 'String'}">${xmlEscape(text)}</Data></Cell>`;
      });
      rows.push(`<Row>${cells.join('')}</Row>`);
    }
    if (section.totals) {
      const cells = section.columns.map((c) => {
        const raw = section.totals[c.key];
        const isNumber = c.type === 'money' || c.type === 'number' || typeof raw === 'number';
        const text = raw === null || raw === undefined ? '' : raw;
        return `<Cell ss:StyleID="total"><Data ss:Type="${isNumber && text !== '' ? 'Number' : 'String'}">${xmlEscape(text)}</Data></Cell>`;
      });
      rows.push(`<Row>${cells.join('')}</Row>`);
    }
    return `<Worksheet ss:Name="${xmlEscape(safeSheetName(section.name, index))}"><Table>${rows.join('')}</Table></Worksheet>`;
  });

  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
<Styles>
 <Style ss:ID="title"><Font ss:Bold="1" ss:Size="14" ss:Color="#0D3B66"/></Style>
 <Style ss:ID="meta"><Font ss:Italic="1" ss:Size="9" ss:Color="#666666"/></Style>
 <Style ss:ID="header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0D3B66" ss:Pattern="Solid"/></Style>
 <Style ss:ID="total"><Font ss:Bold="1"/><Interior ss:Color="#E8EDF5" ss:Pattern="Solid"/></Style>
 <Style ss:ID="number"><NumberFormat ss:Format="#,##0.00"/></Style>
</Styles>
${worksheets.join('\n')}
</Workbook>`;
  return Buffer.from(xml, 'utf8');
};

const csvEscape = (value) => {
  const s = String(value ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const buildCsv = (dataset) => {
  const sections = dataset.sections && dataset.sections.length
    ? dataset.sections
    : [{ name: dataset.title, columns: dataset.columns, rows: dataset.rows, totals: dataset.totals }];
  const lines = [];
  for (const section of sections) {
    lines.push(csvEscape(section.name || dataset.title));
    lines.push(section.columns.map((c) => csvEscape(c.label)).join(','));
    for (const row of section.rows || []) {
      lines.push(section.columns.map((c) => csvEscape(row[c.key])).join(','));
    }
    if (section.totals) lines.push(section.columns.map((c) => csvEscape(section.totals[c.key])).join(','));
    lines.push('');
  }
  return Buffer.from(`\uFEFF${lines.join('\n')}`, 'utf8');
};

const buildPdf = (dataset) => {
  const table = dataset.pdf || { columns: dataset.columns, rows: dataset.rows, totals: dataset.totals };
  const sampleRow = (table.rows || [])[0] || {};
  const columns = table.columns.map((c) => ({
    ...c,
    sample: c.type === 'money' || c.type === 'number'
      ? '9,999,999'
      : String(sampleRow[c.key] ?? '')
  }));
  return createTablePdf({
    title: dataset.title,
    subtitle: dataset.subtitle,
    meta: dataset.meta,
    columns,
    rows: table.rows,
    totals: table.totals,
    footer: 'Inventory Management System · Financial Intelligence'
  });
};

const exportReport = async ({ report, format, from, to, granularity, status }) => {
  const dataset = await buildReport({ report, from, to, granularity, status });
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `${report}-${from || 'start'}-${to || stamp}`;
  const normalized = String(format || 'pdf').toLowerCase();
  if (normalized === 'excel' || normalized === 'xls' || normalized === 'xlsx') {
    return {
      filename: `${base}.xls`,
      mimeType: 'application/vnd.ms-excel',
      buffer: buildExcel(dataset),
      dataset
    };
  }
  if (normalized === 'csv') {
    return {
      filename: `${base}.csv`,
      mimeType: 'text/csv; charset=utf-8',
      buffer: buildCsv(dataset),
      dataset
    };
  }
  return {
    filename: `${base}.pdf`,
    mimeType: 'application/pdf',
    buffer: buildPdf(dataset),
    dataset
  };
};

module.exports = {
  buildReport,
  exportReport,
  buildExcel,
  buildCsv,
  buildPdf,
  REPORT_TYPES: Object.keys(REPORT_BUILDERS)
};
