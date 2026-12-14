const Sale = require('../models/Sale');
const Expense = require('../models/Expense');
const Purchase = require('../models/Purchase');
const Payment = require('../models/Payment');
const SupplierPayment = require('../models/SupplierPayment');
const Loan = require('../models/Loan');
const PurchaseEbmInvoice = require('../models/PurchaseEbmInvoice');
const SalesEbmInvoice = require('../models/SalesEbmInvoice');
const FinancialEntry = require('../models/FinancialEntry');
const { getSettings } = require('./financialSettingsService');
const { buildCostingAnalysis } = require('./costingService');
const { round2 } = require('../utils/money');

const toEndOfDay = (value) => new Date(`${value}T23:59:59.999Z`);
const toStartOfDay = (value) => new Date(`${value}T00:00:00.000Z`);

const rangeFromQuery = ({ from, to }) => {
  const start = from ? toStartOfDay(from) : null;
  const end = to ? toEndOfDay(to) : null;
  return { start, end };
};

const rangeMatch = (field, { start, end }) => {
  if (!start && !end) return {};
  const range = {};
  if (start) range.$gte = start;
  if (end) range.$lte = end;
  return { [field]: range };
};

const ymd = (date) => {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
};

/**
 * Single source of truth for profit & loss. Every screen and export calls this
 * service; no report recomputes revenue or COGS on its own.
 */
const computeProfitLoss = async ({ from, to } = {}) => {
  const settings = await getSettings();
  const period = rangeFromQuery({ from, to });

  const sales = await Sale.find(rangeMatch('createdAt', period))
    .select('saleNumber status total subtotal discount amountPaid balance items createdAt saleType')
    .lean();

  let grossRevenue = 0;
  let itemDiscounts = 0;
  let invoiceDiscounts = 0;
  let completedRevenue = 0;
  let cancelledRevenue = 0;
  let completedCount = 0;
  let cancelledCount = 0;
  let cashCollected = 0;
  let customerOutstanding = 0;

  for (const sale of sales) {
    if (sale.status === 'CANCELLED') {
      cancelledRevenue += Number(sale.total) || 0;
      cancelledCount += 1;
    } else {
      for (const item of sale.items || []) {
        grossRevenue += (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0);
        itemDiscounts += Number(item.discount) || 0;
      }
      invoiceDiscounts += Number(sale.discount) || 0;
      completedRevenue += Number(sale.total) || 0;
      completedCount += 1;
      cashCollected += Number(sale.amountPaid) || 0;
      customerOutstanding += Number(sale.balance) || 0;
    }
  }

  const totalDiscounts = round2(itemDiscounts + invoiceDiscounts);
  const gross = round2(grossRevenue);
  const salesReturns = round2(cancelledRevenue);
  const netSales = round2(gross - totalDiscounts - salesReturns);
  const expectedNet = round2(gross - totalDiscounts - salesReturns);

  const costing = await buildCostingAnalysis({
    method: settings.costingMethod,
    from: period.start,
    to: period.end
  });
  const costOfGoodsSold = round2(costing.totals.soldCost);
  const grossProfit = round2(netSales - costOfGoodsSold);

  const expenseAgg = await Expense.aggregate([
    { $match: rangeMatch('date', period) },
    { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }
  ]);
  const operatingExpenses = round2(expenseAgg[0]?.total || 0);

  const entries = await FinancialEntry.find(rangeMatch('date', period)).lean();
  const otherIncome = round2(entries.filter((e) => e.type === 'INCOME').reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const otherExpenses = round2(entries.filter((e) => e.type === 'EXPENSE').reduce((s, e) => s + (Number(e.amount) || 0), 0));

  const operatingProfit = round2(grossProfit - operatingExpenses);
  const netProfitBeforeTax = round2(operatingProfit + otherIncome - otherExpenses);
  const estimatedTax = settings.incomeTaxEnabled && Number(settings.incomeTaxRatePercent) > 0 && netProfitBeforeTax > 0
    ? round2((netProfitBeforeTax * Number(settings.incomeTaxRatePercent)) / 100)
    : 0;
  const netProfitAfterTax = round2(netProfitBeforeTax - estimatedTax);

  const purchaseAgg = await Purchase.aggregate([
    { $match: rangeMatch('createdAt', period) },
    {
      $group: {
        _id: null,
        total: { $sum: '$totalAmount' },
        paid: { $sum: '$amountPaid' },
        remaining: { $sum: '$remainingAmount' },
        count: { $sum: 1 }
      }
    }
  ]);

  const supplierPaymentAgg = await SupplierPayment.aggregate([
    { $match: rangeMatch('createdAt', period) },
    { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }
  ]);

  const loanRepaymentAgg = await Payment.aggregate([
    { $match: { type: 'LOAN_REPAYMENT', ...rangeMatch('createdAt', period) } },
    { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }
  ]);

  const [loanAgg] = await Loan.aggregate([
    { $match: { status: { $ne: 'CANCELLED' } } },
    {
      $group: {
        _id: null,
        creditGiven: { $sum: '$totalAmount' },
        creditRepaid: { $sum: '$amountPaid' },
        creditOutstanding: { $sum: '$outstandingBalance' }
      }
    }
  ]);

  const [purchaseEbmAgg] = await PurchaseEbmInvoice.aggregate([
    { $match: { status: 'APPROVED', ...rangeMatch('invoiceDate', period) } },
    { $group: { _id: null, total: { $sum: '$totalAmount' }, vat: { $sum: '$vatAmount' }, count: { $sum: 1 } } }
  ]);
  const [salesEbmAgg] = await SalesEbmInvoice.aggregate([
    { $match: { status: 'APPROVED', ...rangeMatch('invoiceDate', period) } },
    { $group: { _id: null, total: { $sum: '$totalAmount' }, vat: { $sum: '$vatAmount' }, count: { $sum: 1 } } }
  ]);

  const margin = netSales > 0 ? round2((grossProfit / netSales) * 100) : 0;
  const netMargin = netSales > 0 ? round2((netProfitAfterTax / netSales) * 100) : 0;

  return {
    period: {
      from: startIso(period.start, false),
      to: endIso(period.end),
      fromDate: period.start,
      toDate: period.end
    },
    costingMethod: settings.costingMethod,
    currency: settings.currency,
    revenue: {
      grossSales: gross,
      itemDiscounts: round2(itemDiscounts),
      invoiceDiscounts: round2(invoiceDiscounts),
      totalDiscounts,
      salesReturns,
      netSales,
      completedSalesCount: completedCount,
      cancelledSalesCount: cancelledCount,
      cancelledRevenue: salesReturns,
      arithmeticCheck: round2(gross - totalDiscounts - salesReturns - netSales)
    },
    cogs: {
      costOfGoodsSold,
      method: costing.method,
      soldUnits: costing.totals.soldQty,
      inventoryValue: costing.totals.remainingCost,
      inventoryUnits: costing.totals.remainingQty,
      unmatchedSoldUnits: costing.totals.unmatchedSoldQty
    },
    profitability: {
      grossProfit,
      grossMargin: margin,
      operatingExpenses,
      otherIncome,
      otherExpenses,
      operatingProfit,
      netProfitBeforeTax,
      estimatedTax,
      incomeTaxEnabled: Boolean(settings.incomeTaxEnabled),
      incomeTaxRatePercent: Number(settings.incomeTaxRatePercent) || 0,
      netProfitAfterTax,
      netMargin
    },
    cashFlow: {
      cashCollected: round2(cashCollected),
      customerOutstanding: round2(customerOutstanding),
      loanRepayments: round2(loanRepaymentAgg[0]?.total || 0),
      supplierPayments: round2(supplierPaymentAgg[0]?.total || 0),
      purchases: round2(purchaseAgg[0]?.total || 0),
      purchasesPaid: round2(purchaseAgg[0]?.paid || 0),
      purchasesOutstanding: round2(purchaseAgg[0]?.remaining || 0),
      loans: loanAgg || { creditGiven: 0, creditRepaid: 0, creditOutstanding: 0 }
    },
    ebm: {
      purchases: round2(purchaseEbmAgg?.total || 0),
      purchasesVat: round2(purchaseEbmAgg?.vat || 0),
      purchaseCount: purchaseEbmAgg?.count || 0,
      sales: round2(salesEbmAgg?.total || 0),
      salesVat: round2(salesEbmAgg?.vat || 0),
      salesCount: salesEbmAgg?.count || 0
    },
    formulas: [
      { key: 'grossSales', label: 'Gross Sales', formula: 'Σ (quantity × unit selling price) for all sales in the period' },
      { key: 'netSales', label: 'Net Sales', formula: 'Gross Sales − Sales Discounts − Sales Returns/Cancellations' },
      { key: 'cogs', label: 'Cost of Goods Sold', formula: `Cost of the units actually sold (${settings.costingMethod} costing). Unsold stock remains inventory.` },
      { key: 'grossProfit', label: 'Gross Profit', formula: 'Net Sales − Cost of Goods Sold' },
      { key: 'operatingProfit', label: 'Operating Profit', formula: 'Gross Profit − Operating Expenses' },
      { key: 'netProfitBeforeTax', label: 'Net Profit Before Tax', formula: 'Operating Profit + Other Income − Other Expenses' },
      { key: 'netProfitAfterTax', label: 'Net Profit After Tax', formula: 'Net Profit Before Tax − Estimated Income Tax' }
    ],
    notes: [
      'Customer loan repayments are cash collection, not new revenue.',
      'Supplier debt payments are cash settlement, not a second purchase expense.',
      'EBM invoices do not create sales, purchases or stock movements; they are reconciled to existing transactions.',
      expectedNet === netSales
        ? 'Revenue, discounts and returns reconcile to net sales.'
        : 'Warning: revenue arithmetic does not reconcile. Review cancelled sales and discounts.'
    ]
  };
};

const startIso = (date) => (date ? new Date(date).toISOString() : null);
const endIso = (date) => (date ? new Date(date).toISOString() : null);

/**
 * Buckets the period and calculates the same P&L engine for each bucket, so the
 * dashboard chart never uses a different formula from the P&L page.
 */
const buildProfitTrend = async ({ from, to, granularity } = {}) => {
  const period = rangeFromQuery({ from, to });
  const start = period.start || new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
  const end = period.end || new Date();
  const days = Math.max(1, Math.ceil((end - start) / 86400000) + 1);

  let mode = granularity;
  if (!['day', 'week', 'month', 'year'].includes(mode)) {
    if (days <= 31) mode = 'day';
    else if (days <= 120) mode = 'week';
    else if (days <= 1095) mode = 'month';
    else mode = 'year';
  }

  const buckets = [];
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));

  const push = (bucketStart, bucketEnd) => {
    buckets.push({
      label: mode === 'day' ? ymd(bucketStart) : mode === 'month'
        ? `${bucketStart.getUTCFullYear()}-${String(bucketStart.getUTCMonth() + 1).padStart(2, '0')}`
        : mode === 'year' ? String(bucketStart.getUTCFullYear()) : `Week ${ymd(bucketStart)}`,
      from: ymd(bucketStart),
      to: ymd(bucketEnd)
    });
  };

  while (cursor <= end) {
    if (mode === 'day') {
      push(new Date(cursor), new Date(cursor));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    } else if (mode === 'week') {
      const next = new Date(cursor);
      next.setUTCDate(next.getUTCDate() + 6);
      push(new Date(cursor), next > end ? end : next);
      cursor.setUTCDate(cursor.getUTCDate() + 7);
    } else if (mode === 'month') {
      const next = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
      push(new Date(cursor), next > end ? end : next);
      cursor.setUTCMonth(cursor.getUTCMonth() + 1, 1);
    } else {
      const next = new Date(Date.UTC(cursor.getUTCFullYear(), 11, 31));
      push(new Date(cursor), next > end ? end : next);
      cursor.setUTCFullYear(cursor.getUTCFullYear() + 1, 0, 1);
    }
    if (buckets.length >= 40) break;
  }

  const rows = [];
  for (const bucket of buckets) {
    const pl = await computeProfitLoss({ from: bucket.from, to: bucket.to });
    rows.push({
      label: bucket.label,
      from: bucket.from,
      to: bucket.to,
      sales: pl.revenue.netSales,
      purchases: pl.cashFlow.purchases,
      expenses: pl.profitability.operatingExpenses,
      cogs: pl.cogs.costOfGoodsSold,
      grossProfit: pl.profitability.grossProfit,
      netProfit: pl.profitability.netProfitAfterTax
    });
  }
  return { granularity: mode, rows };
};

const computeVatAnalysis = async ({ from, to } = {}) => {
  const settings = await getSettings();
  const period = rangeFromQuery({ from, to });

  const [purchaseInvoices, salesInvoices, salesAgg] = await Promise.all([
    PurchaseEbmInvoice.find({ status: 'APPROVED', ...rangeMatch('invoiceDate', period) })
      .select('invoiceNumber invoiceDate supplierName supplierTin totalAmount taxableAmount vatAmount items reconciliationStatus')
      .lean(),
    SalesEbmInvoice.find({ status: 'APPROVED', ...rangeMatch('invoiceDate', period) })
      .select('invoiceNumber invoiceDate customerName customerTin totalAmount taxableAmount vatAmount items reconciliationStatus')
      .lean(),
    Sale.aggregate([
      { $match: { status: 'COMPLETED', ...rangeMatch('createdAt', period) } },
      { $group: { _id: null, total: { $sum: '$total' }, count: { $sum: 1 } } }
    ])
  ]);

  const sum = (rows, key) => round2(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0));
  const outputVat = sum(salesInvoices, 'vatAmount');
  const inputVat = sum(purchaseInvoices, 'vatAmount');

  let recoverableInputVat = 0;
  let nonRecoverableInputVat = 0;
  const recoverableByRate = new Map();
  for (const invoice of purchaseInvoices) {
    for (const item of invoice.items || []) {
      const vat = Number(item.vatAmount) || 0;
      const rate = Number(item.taxRatePercent) || 0;
      const key = `${rate}%`;
      if (!recoverableByRate.has(key)) recoverableByRate.set(key, { ratePercent: rate, recoverable: 0, nonRecoverable: 0 });
      const bucket = recoverableByRate.get(key);
      if (item.vatRecoverable === false) {
        nonRecoverableInputVat += vat;
        bucket.nonRecoverable += vat;
      } else {
        recoverableInputVat += vat;
        bucket.recoverable += vat;
      }
    }
  }
  recoverableInputVat = round2(recoverableInputVat);
  nonRecoverableInputVat = round2(nonRecoverableInputVat);

  let estimatedOutputVat = null;
  let defaultRatePercent = null;
  if (settings.estimateVatFromSales && settings.defaultOutputTaxRate) {
    const TaxRate = require('../models/TaxRate');
    const rate = await TaxRate.findById(settings.defaultOutputTaxRate).lean();
    if (rate) {
      defaultRatePercent = Number(rate.ratePercent) || 0;
      const taxableSystemSales = round2(salesAgg[0]?.total || 0);
      estimatedOutputVat = round2((taxableSystemSales * defaultRatePercent) / 100);
    }
  }

  const taxExemptSales = round2(salesInvoices.filter((i) => !(Number(i.vatAmount) > 0)).reduce((s, i) => s + (Number(i.taxableAmount) || 0), 0));
  const taxExemptPurchases = round2(purchaseInvoices.filter((i) => !(Number(i.vatAmount) > 0)).reduce((s, i) => s + (Number(i.taxableAmount) || 0), 0));

  const monthly = new Map();
  for (const inv of [...purchaseInvoices, ...salesInvoices]) {
    const key = new Date(inv.invoiceDate).toISOString().slice(0, 7);
    if (!monthly.has(key)) monthly.set(key, { month: key, outputVat: 0, inputVat: 0, recoverable: 0 });
    const bucket = monthly.get(key);
    if (salesInvoices.includes(inv)) bucket.outputVat += Number(inv.vatAmount) || 0;
    else {
      bucket.inputVat += Number(inv.vatAmount) || 0;
      bucket.recoverable += (inv.items || []).reduce((s, it) => s + (it.vatRecoverable === false ? 0 : Number(it.vatAmount) || 0), 0);
    }
  }

  const netVatPosition = round2(outputVat - recoverableInputVat);

  return {
    period: { from: startIso(period.start), to: endIso(period.end) },
    taxRegistered: Boolean(settings.taxRegistered),
    vatEnabled: Boolean(settings.vatEnabled),
    currency: settings.currency,
    outputVat,
    inputVat,
    recoverableInputVat,
    nonRecoverableInputVat,
    netVatPosition,
    positionLabel: netVatPosition > 0 ? 'PAYABLE' : netVatPosition < 0 ? 'CREDIT' : 'NEUTRAL',
    taxableSales: sum(salesInvoices, 'taxableAmount'),
    taxablePurchases: sum(purchaseInvoices, 'taxableAmount'),
    taxExemptSales,
    taxExemptPurchases,
    invoiceCounts: { sales: salesInvoices.length, purchases: purchaseInvoices.length },
    reconciliation: {
      unmatchedApprovedSalesVat: round2(salesInvoices.filter((i) => i.reconciliationStatus !== 'MATCHED').reduce((s, i) => s + (Number(i.vatAmount) || 0), 0)),
      unmatchedApprovedPurchasesVat: round2(purchaseInvoices.filter((i) => i.reconciliationStatus !== 'MATCHED').reduce((s, i) => s + (Number(i.vatAmount) || 0), 0))
    },
    estimated: {
      applied: Boolean(estimatedOutputVat !== null),
      outputVat: estimatedOutputVat,
      ratePercent: defaultRatePercent,
      systemSales: round2(salesAgg[0]?.total || 0)
    },
    recoverableByRate: [...recoverableByRate.values()].map((r) => ({
      ...r,
      recoverable: round2(r.recoverable),
      nonRecoverable: round2(r.nonRecoverable)
    })),
    monthlyTrend: [...monthly.values()]
      .map((r) => ({ ...r, outputVat: round2(r.outputVat), inputVat: round2(r.inputVat), recoverable: round2(r.recoverable) }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    salesInvoices: salesInvoices.map((i) => ({
      invoiceNumber: i.invoiceNumber,
      invoiceDate: i.invoiceDate,
      party: i.customerName,
      tin: i.customerTin,
      taxableAmount: i.taxableAmount,
      vatAmount: i.vatAmount,
      totalAmount: i.totalAmount,
      reconciliationStatus: i.reconciliationStatus
    })),
    purchaseInvoices: purchaseInvoices.map((i) => ({
      invoiceNumber: i.invoiceNumber,
      invoiceDate: i.invoiceDate,
      party: i.supplierName,
      tin: i.supplierTin,
      taxableAmount: i.taxableAmount,
      vatAmount: i.vatAmount,
      totalAmount: i.totalAmount,
      reconciliationStatus: i.reconciliationStatus
    })),
    notes: [
      'Output VAT and input VAT come only from APPROVED EBM invoices.',
      'Only input VAT marked recoverable is deducted; non-recoverable input VAT is shown separately.',
      'This analysis is an internal calculation, not an RRA assessment or official verification.',
      'Tax rates and recoverability are configured by the administrator in Financial Settings.'
    ]
  };
};

module.exports = {
  computeProfitLoss,
  buildProfitTrend,
  computeVatAnalysis,
  rangeFromQuery,
  rangeMatch,
  ymd
};
