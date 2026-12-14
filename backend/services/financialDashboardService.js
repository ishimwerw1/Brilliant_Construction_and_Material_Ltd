const PurchaseEbmInvoice = require('../models/PurchaseEbmInvoice');
const SalesEbmInvoice = require('../models/SalesEbmInvoice');
const InvoiceReconciliation = require('../models/InvoiceReconciliation');
const SupplierPayment = require('../models/SupplierPayment');
const Loan = require('../models/Loan');
const { computeProfitLoss, buildProfitTrend, computeVatAnalysis, rangeFromQuery } = require('./profitLossService');
const { round2 } = require('../utils/money');

const ymd = (date) => {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
};

const defaultPeriod = ({ from, to }) => {
  if (from && to) return { from, to };
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { from: from || ymd(start), to: to || ymd(now) };
};

const previousPeriod = ({ from, to }) => {
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T23:59:59.999Z`);
  const days = Math.max(1, Math.round((end - start) / 86400000) + 1);
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(start.getTime() - days * 86400000);
  return { from: ymd(prevStart), to: ymd(prevEnd) };
};

const getDashboard = async ({ from, to } = {}) => {
  const period = defaultPeriod({ from, to });
  const prev = previousPeriod(period);

  const [pl, trend, vat, previousPl] = await Promise.all([
    computeProfitLoss(period),
    buildProfitTrend(period),
    computeVatAnalysis(period),
    computeProfitLoss(prev)
  ]);

  const range = rangeFromQuery({ from: period.from, to: period.to });

  const [purchaseEbm, salesEbm, reconSummary, supplierDebt, loans] = await Promise.all([
    PurchaseEbmInvoice.aggregate([
      { $match: { status: 'APPROVED', invoiceDate: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: null, total: { $sum: '$totalAmount' }, vat: { $sum: '$vatAmount' }, count: { $sum: 1 } } }
    ]),
    SalesEbmInvoice.aggregate([
      { $match: { status: 'APPROVED', invoiceDate: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: null, total: { $sum: '$totalAmount' }, vat: { $sum: '$vatAmount' }, count: { $sum: 1 } } }
    ]),
    InvoiceReconciliation.aggregate([
      { $match: { status: { $ne: 'VOID' } } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]),
    SupplierPayment.aggregate([
      { $match: { createdAt: { $gte: range.start, $lte: range.end } } },
      { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }
    ]),
    Loan.aggregate([
      { $match: { status: { $ne: 'CANCELLED' } } },
      { $group: { _id: null, total: { $sum: '$totalAmount' }, repaid: { $sum: '$amountPaid' }, outstanding: { $sum: '$outstandingBalance' } } }
    ])
  ]);

  const recon = reconSummary.reduce((acc, row) => {
    acc[row._id] = row.count;
    return acc;
  }, {});
  const unreconciledCount =
    (recon.UNRECONCILED || 0) +
    (recon.UNMATCHED || 0) +
    (recon.PENDING_REVIEW || 0) +
    (recon.MISMATCH || 0) +
    (recon.PARTIALLY_MATCHED || 0);

  const salesChange = previousPl.revenue.netSales > 0
    ? round2(((pl.revenue.netSales - previousPl.revenue.netSales) / previousPl.revenue.netSales) * 100)
    : null;
  const profitChange = previousPl.profitability.netProfitAfterTax !== 0
    ? round2(((pl.profitability.netProfitAfterTax - previousPl.profitability.netProfitAfterTax) / Math.abs(previousPl.profitability.netProfitAfterTax)) * 100)
    : null;

  const insights = [];
  if (pl.profitability.netProfitAfterTax > 0) {
    insights.push({
      type: 'positive',
      title: 'Your business is profitable',
      message: `Net profit after tax for this period is ${pl.currency} ${pl.profitability.netProfitAfterTax.toLocaleString()} (${pl.profitability.netMargin}% margin).`
    });
  } else if (pl.profitability.netProfitAfterTax < 0) {
    insights.push({
      type: 'negative',
      title: 'Your business is operating at a loss',
      message: `The period shows a net loss of ${pl.currency} ${Math.abs(pl.profitability.netProfitAfterTax).toLocaleString()}. Review expenses, discounts and pricing.`
    });
  } else {
    insights.push({
      type: 'neutral',
      title: 'Break-even period',
      message: 'Revenue exactly covers costs and expenses for this period.'
    });
  }

  if (salesChange !== null) {
    insights.push({
      type: salesChange >= 0 ? 'positive' : 'warning',
      title: salesChange >= 0 ? 'Sales have increased' : 'Sales have decreased',
      message: `Net sales are ${Math.abs(salesChange)}% ${salesChange >= 0 ? 'higher' : 'lower'} than the previous comparable period (${prev.from} to ${prev.to}).`
    });
  }

  if (pl.profitability.operatingExpenses > 0 && pl.revenue.netSales > 0) {
    const expenseRatio = round2((pl.profitability.operatingExpenses / pl.revenue.netSales) * 100);
    insights.push({
      type: expenseRatio > 40 ? 'warning' : 'info',
      title: 'Operating expenses',
      message: `Operating expenses are ${expenseRatio}% of net sales. ${expenseRatio > 40 ? 'They are significantly reducing profit.' : 'They are within a moderate range.'}`
    });
  }

  if (unreconciledCount > 0) {
    insights.push({
      type: 'warning',
      title: 'Unreconciled EBM invoices',
      message: `${unreconciledCount} reconciliation record(s) need attention. VAT figures may change after review.`
    });
  }

  if (pl.cogs.unmatchedSoldUnits > 0) {
    insights.push({
      type: 'warning',
      title: 'Sold units without purchase batch cost',
      message: `${pl.cogs.unmatchedSoldUnits} sold unit(s) had no matching purchase batch and were valued at the current buying price.`
    });
  }

  const vatPosition = vat.netVatPosition;
  return {
    period: { from: period.from, to: period.to, previousFrom: prev.from, previousTo: prev.to },
    currency: pl.currency,
    costingMethod: pl.costingMethod,
    taxSettings: {
      vatEnabled: vat.vatEnabled,
      taxRegistered: vat.taxRegistered
    },
    cards: {
      totalEbmPurchases: round2(purchaseEbm[0]?.total || 0),
      totalEbmSales: round2(salesEbm[0]?.total || 0),
      costOfGoodsSold: pl.cogs.costOfGoodsSold,
      grossProfit: pl.profitability.grossProfit,
      operatingExpenses: pl.profitability.operatingExpenses,
      netProfit: pl.profitability.netProfitAfterTax,
      profitMargin: pl.profitability.netMargin,
      vatPosition,
      purchaseCount: purchaseEbm[0]?.count || 0,
      salesInvoiceCount: salesEbm[0]?.count || 0,
      inventoryValue: pl.cogs.inventoryValue,
      customerOutstanding: pl.cashFlow.customerOutstanding,
      supplierPayments: round2(supplierDebt[0]?.total || 0),
      loanOutstanding: round2(loans[0]?.outstanding || 0),
      cashCollected: pl.cashFlow.cashCollected
    },
    profitLoss: pl,
    trend: trend.rows,
    trendGranularity: trend.granularity,
    vat,
    breakdown: [
      { label: 'Gross Profit', value: pl.profitability.grossProfit, type: 'positive' },
      { label: 'Operating Expenses', value: -pl.profitability.operatingExpenses, type: 'negative' },
      { label: 'Other Income', value: pl.profitability.otherIncome, type: 'positive' },
      { label: 'Other Expenses', value: -pl.profitability.otherExpenses, type: 'negative' },
      { label: 'Estimated Tax', value: -pl.profitability.estimatedTax, type: 'negative' },
      { label: 'Net Profit After Tax', value: pl.profitability.netProfitAfterTax, type: 'total' }
    ],
    reconciliation: {
      statuses: recon,
      unreconciledCount
    },
    insights,
    salesChange,
    profitChange
  };
};

module.exports = { getDashboard, defaultPeriod, previousPeriod };
