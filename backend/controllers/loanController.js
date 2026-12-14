const Loan = require('../models/Loan');
const Payment = require('../models/Payment');
const ApiError = require('../utils/ApiError');
const {
  repayLoan,
  repayCustomerLoans,
  repayLoanItem,
  removeLoanItem,
  updateLoanItem,
  normalizeLegacyItems,
  ensureItemMetadata,
  round2
} = require('../services/saleService');
const { logAction, ACTIONS } = require('../services/auditService');
const { wrapAsync } = require('../middleware/errorHandler');

const EPS = 0.001;

/** Lazily flags overdue loans whenever loans are listed/viewed. */
const flagOverdue = async () => {
  await Loan.updateMany(
    { dueDate: { $lt: new Date() }, outstandingBalance: { $gt: EPS }, status: { $in: ['ACTIVE', 'PARTIALLY_PAID'] } },
    { $set: { status: 'OVERDUE' } }
  );
};

const loanCategoryMatch = (category) => {
  const now = new Date();
  const open = { status: { $ne: 'CANCELLED' } };
  switch (category) {
    case 'paid':
      return { ...open, outstandingBalance: { $lte: EPS } };
    case 'unpaid':
      return { ...open, outstandingBalance: { $gt: EPS }, amountPaid: { $lte: EPS } };
    case 'partial':
      return { ...open, outstandingBalance: { $gt: EPS }, amountPaid: { $gt: EPS } };
    case 'overdue':
      return {
        ...open,
        outstandingBalance: { $gt: EPS },
        dueDate: { $exists: true, $ne: null, $lt: now }
      };
    default:
      return {};
  }
};

const loanSearchMatch = (search) => {
  if (!search?.trim()) return null;
  const s = new RegExp(search.trim(), 'i');
  return {
    $or: [
      { customerName: s },
      { customerPhone: s },
      { loanNumber: s },
      { saleNumber: s },
      { orderNumber: s },
      { 'items.productName': s }
    ]
  };
};

const loanDateMatch = (from, to) => {
  if (!from && !to) return null;
  const range = {};
  if (from) range.$gte = new Date(from);
  if (to) range.$lte = new Date(`${to}T23:59:59.999Z`);
  return { createdAt: range };
};

const LOAN_SORTS = {
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  loanNumber: 'loanNumber',
  customerName: 'customerName',
  totalAmount: 'totalAmount',
  amountPaid: 'amountPaid',
  outstandingBalance: 'outstandingBalance',
  dueDate: 'dueDate'
};

const parseLoanSort = (value) => {
  const [key, direction] = String(value || 'createdAt_desc').split('_');
  return { [LOAN_SORTS[key] || 'createdAt']: direction === 'asc' ? 1 : -1 };
};

const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Converts one loan item into an independent customer product debt. */
const buildDebtProduct = (loan, item, itemIndex) => {
  const quantity = Number(item.quantity) || 0;
  const unitPrice = Number(item.unitPrice) || 0;
  const originalDebt = round2(Number(item.totalAmount) || quantity * unitPrice);
  let amountPaid = round2(Number(item.amountPaid) || 0);
  let outstandingBalance = round2(Number(item.outstandingBalance) || 0);

  // Legacy loans can have zeroed per-item financials even though the loan-level
  // totals are correct. Only derive values that are unambiguous; never split a
  // multi-product payment by guesswork.
  if (originalDebt > EPS && outstandingBalance <= EPS && amountPaid <= EPS && Number(loan.outstandingBalance) <= EPS) {
    amountPaid = originalDebt;
  }
  if (originalDebt > EPS && outstandingBalance <= EPS && amountPaid > EPS && amountPaid >= originalDebt - EPS) {
    outstandingBalance = 0;
  }
  if (originalDebt > EPS && outstandingBalance <= EPS && amountPaid > EPS) {
    outstandingBalance = round2(Math.max(0, originalDebt - amountPaid));
  }

  const status = outstandingBalance <= EPS
    ? 'PAID'
    : amountPaid <= EPS
      ? 'UNPAID'
      : 'PARTIALLY_PAID';

  return {
    productDebtId: `${loan._id}-${itemIndex}`,
    loanId: loan._id,
    loanNumber: loan.loanNumber,
    saleId: loan.sale,
    saleNumber: loan.saleNumber,
    orderId: loan.order,
    orderNumber: loan.orderNumber,
    itemIndex,
    productId: item.product || null,
    productName: item.productName || 'Product',
    productSku: item.productSku || '',
    quantity,
    unitPrice,
    originalDebt,
    totalAmount: originalDebt,
    amountPaid,
    outstandingBalance,
    borrowedAt: item.borrowedAt || loan.createdAt,
    dueDate: loan.dueDate || null,
    paidAt: item.paidAt || null,
    status,
    loanStatus: loan.status
  };
};

const customerKeyOf = (loan) => {
  const raw = loan.customer;
  return raw && raw._id ? String(raw._id) : String(raw || '');
};

/** Groups fully-populated loans into one entry per customer with independent product debts. */
const buildCustomerGroups = (loans) => {
  const now = new Date();
  const groups = new Map();

  for (const loanDoc of loans) {
    const loan = loanDoc.toObject ? loanDoc.toObject() : loanDoc;
    ensureItemMetadata(loan);
    normalizeLegacyItems(loan);
    if (loan.status === 'CANCELLED') continue;

    const key = customerKeyOf(loan);
    if (!key) continue;

    let group = groups.get(key);
    if (!group) {
      group = {
        _id: key,
        customerId: key,
        customerName: loan.customerName || loan.customer?.name || '—',
        customerPhone: loan.customerPhone || loan.customer?.phone || '',
        products: [],
        loanIds: new Set(),
        createdAt: loan.createdAt
      };
      groups.set(key, group);
    }
    if (loan.customerName) group.customerName = loan.customerName;
    if (loan.customerPhone) group.customerPhone = loan.customerPhone;
    if (loan.customer?.name) group.customerName = loan.customer.name;
    if (loan.customer?.phone) group.customerPhone = loan.customer.phone;
    group.loanIds.add(String(loan._id));

    (loan.items || []).forEach((item, idx) => {
      if ((item.status || 'UNPAID') === 'REMOVED') return;
      group.products.push(buildDebtProduct(loan, item, idx));
    });
  }

  return Array.from(groups.values()).map((group) => {
    const products = group.products.sort((a, b) => new Date(a.borrowedAt) - new Date(b.borrowedAt));
    const totalOriginalDebt = round2(products.reduce((s, p) => s + p.originalDebt, 0));
    const totalPaid = round2(products.reduce((s, p) => s + p.amountPaid, 0));
    const outstandingBalance = round2(products.reduce((s, p) => s + p.outstandingBalance, 0));
    const paidCount = products.filter((p) => p.status === 'PAID').length;
    const partialCount = products.filter((p) => p.status === 'PARTIALLY_PAID').length;
    const unpaidCount = products.filter((p) => p.status === 'UNPAID').length;
    const overdueProducts = products.filter(
      (p) => p.outstandingBalance > EPS && p.dueDate && new Date(p.dueDate) < now
    );
    const lastBorrowingDate = products.reduce((latest, p) => {
      const date = p.borrowedAt ? new Date(p.borrowedAt) : null;
      if (!date) return latest;
      return !latest || date > latest ? date : latest;
    }, null);

    return {
      _id: group._id,
      customerId: group.customerId,
      customerName: group.customerName,
      customerPhone: group.customerPhone,
      products,
      productCount: products.length,
      loanCount: group.loanIds.size,
      totalOriginalDebt,
      totalAmount: totalOriginalDebt,
      totalPaid,
      amountPaid: totalPaid,
      outstandingBalance,
      paidCount,
      partialCount,
      unpaidCount,
      overallStatus: outstandingBalance <= EPS ? 'PAID' : totalPaid <= EPS ? 'UNPAID' : 'PARTIALLY_PAID',
      lastBorrowingDate,
      latestCreatedAt: lastBorrowingDate || group.createdAt,
      isOverdue: overdueProducts.length > 0,
      overdueCount: overdueProducts.length,
      overdueAmount: round2(overdueProducts.reduce((s, p) => s + p.outstandingBalance, 0))
    };
  });
};

const groupedCategoryMatch = (customer, category) => {
  switch (String(category || 'all').toLowerCase()) {
    case 'paid':
      return customer.outstandingBalance <= EPS;
    case 'unpaid':
      return customer.outstandingBalance > EPS && customer.totalPaid <= EPS;
    case 'partial':
      return customer.outstandingBalance > EPS && customer.totalPaid > EPS;
    case 'overdue':
      return customer.isOverdue;
    default:
      return true;
  }
};

const GROUPED_SORTS = {
  lastBorrowingDate: (a, b) => new Date(a.lastBorrowingDate || 0) - new Date(b.lastBorrowingDate || 0),
  createdAt: (a, b) => new Date(a.latestCreatedAt || 0) - new Date(b.latestCreatedAt || 0),
  outstandingBalance: (a, b) => a.outstandingBalance - b.outstandingBalance,
  totalAmount: (a, b) => a.totalOriginalDebt - b.totalOriginalDebt,
  totalPaid: (a, b) => a.totalPaid - b.totalPaid,
  productCount: (a, b) => a.productCount - b.productCount,
  customerName: (a, b) => String(a.customerName || '').localeCompare(String(b.customerName || ''))
};

const parseGroupedSort = (value) => {
  const [key, direction] = String(value || 'lastBorrowingDate_desc').split('_');
  return { comparator: GROUPED_SORTS[key] || GROUPED_SORTS.lastBorrowingDate, direction: direction === 'asc' ? 1 : -1 };
};

/** Shared builder for the customer-grouped loans listing. */
const buildGroupedCustomers = async ({
  search,
  from,
  to,
  customer,
  category,
  sort,
  page,
  limit
} = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Number(limit) || 15);
  const dateRange = {};
  if (from) dateRange.$gte = new Date(from);
  if (to) dateRange.$lte = new Date(`${to}T23:59:59.999Z`);

  const baseMatch = { status: { $ne: 'CANCELLED' } };
  if (from || to) baseMatch.createdAt = dateRange;
  if (customer) baseMatch.customer = customer;

  // Search customers (not individual loans) so every product of a matching
  // customer is returned even when snapshots differ between loans.
  if (search?.trim()) {
    const s = new RegExp(escapeRegex(search.trim()), 'i');
    const customerIds = await Loan.distinct('customer', {
      status: { $ne: 'CANCELLED' },
      $or: [{ customerName: s }, { customerPhone: s }]
    });
    if (!customerIds.length) {
      return {
        customers: [],
        total: 0,
        page: 1,
        pages: 1,
        stats: emptyGroupedStats()
      };
    }
    baseMatch.customer = customer ? customer : { $in: customerIds };
  }

  const loans = await Loan.find(baseMatch)
    .populate('customer', 'name phone')
    .sort({ createdAt: -1 });

  const allGroups = buildCustomerGroups(loans);
  const stats = groupedStats(allGroups);
  const filtered = allGroups.filter((group) => groupedCategoryMatch(group, category));

  const { comparator, direction } = parseGroupedSort(sort);
  filtered.sort((a, b) => comparator(a, b) * direction);

  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / safeLimit));
  const effectivePage = Math.min(safePage, pages);
  const customers = filtered.slice((effectivePage - 1) * safeLimit, effectivePage * safeLimit);

  return { customers, total, page: effectivePage, pages, stats };
};

const emptyGroupedStats = () => ({
  totalCustomers: 0,
  totalLoans: 0,
  productCount: 0,
  totalLoanAmount: 0,
  totalPaidAmount: 0,
  outstandingBalance: 0,
  paidCount: 0,
  unpaidCount: 0,
  partialCount: 0,
  overdueCount: 0,
  overdueAmount: 0
});

const groupedStats = (groups) => {
  const stats = emptyGroupedStats();
  for (const group of groups) {
    stats.totalCustomers += 1;
    stats.totalLoans += group.loanCount;
    stats.productCount += group.productCount;
    stats.totalLoanAmount += group.totalOriginalDebt;
    stats.totalPaidAmount += group.totalPaid;
    stats.outstandingBalance += group.outstandingBalance;
    if (group.overallStatus === 'PAID') stats.paidCount += 1;
    else if (group.overallStatus === 'UNPAID') stats.unpaidCount += 1;
    else stats.partialCount += 1;
    if (group.isOverdue) {
      stats.overdueCount += 1;
      stats.overdueAmount += group.overdueAmount;
    }
  }
  stats.totalLoanAmount = round2(stats.totalLoanAmount);
  stats.totalPaidAmount = round2(stats.totalPaidAmount);
  stats.outstandingBalance = round2(stats.outstandingBalance);
  stats.overdueAmount = round2(stats.overdueAmount);
  return stats;
};

const buildSummary = async ({ search, from, to } = {}) => {
  const match = { status: { $ne: 'CANCELLED' } };
  const searchMatch = loanSearchMatch(search);
  const dateMatch = loanDateMatch(from, to);
  if (searchMatch) Object.assign(match, searchMatch);
  if (dateMatch) Object.assign(match, dateMatch);

  const now = new Date();
  const [stats] = await Loan.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        totalLoans: { $sum: 1 },
        totalLoanAmount: { $sum: '$totalAmount' },
        totalPaidAmount: { $sum: '$amountPaid' },
        outstandingBalance: { $sum: '$outstandingBalance' },
        paidCount: { $sum: { $cond: [{ $lte: ['$outstandingBalance', EPS] }, 1, 0] } },
        unpaidCount: {
          $sum: {
            $cond: [
              { $and: [{ $gt: ['$outstandingBalance', EPS] }, { $lte: ['$amountPaid', EPS] }] },
              1,
              0
            ]
          }
        },
        partialCount: {
          $sum: {
            $cond: [
              { $and: [{ $gt: ['$outstandingBalance', EPS] }, { $gt: ['$amountPaid', EPS] }] },
              1,
              0
            ]
          }
        },
        overdueCount: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $gt: ['$outstandingBalance', EPS] },
                  { $ne: [{ $ifNull: ['$dueDate', null] }, null] },
                  { $lt: ['$dueDate', now] }
                ]
              },
              1,
              0
            ]
          }
        },
        overdueAmount: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $gt: ['$outstandingBalance', EPS] },
                  { $ne: [{ $ifNull: ['$dueDate', null] }, null] },
                  { $lt: ['$dueDate', now] }
                ]
              },
              '$outstandingBalance',
              0
            ]
          }
        }
      }
    }
  ]);

  return stats || {
    totalLoans: 0, totalLoanAmount: 0, totalPaidAmount: 0, outstandingBalance: 0,
    paidCount: 0, unpaidCount: 0, partialCount: 0, overdueCount: 0, overdueAmount: 0
  };
};

const attachPaidDates = async (loans) => {
  const missing = loans
    .filter((l) => !l.paidAt && Number(l.outstandingBalance) <= EPS)
    .map((l) => l._id);
  let byLoan = new Map();
  if (missing.length) {
    const rows = await Payment.aggregate([
      { $match: { loan: { $in: missing } } },
      { $group: { _id: '$loan', lastPayment: { $max: '$createdAt' } } }
    ]);
    byLoan = new Map(rows.map((r) => [String(r._id), r.lastPayment]));
  }
  return loans.map((loan) => {
    const plain = loan.toObject ? loan.toObject() : loan;
    const fallback = byLoan.get(String(plain._id));
    return { ...plain, paidAt: plain.paidAt || fallback || null };
  });
};

/** Per-loan list used by the independent Loans module (one row per loan). */
exports.listRecords = wrapAsync(async (req, res) => {
  await flagOverdue();

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(200, Number(req.query.limit) || 20);
  const match = loanCategoryMatch(String(req.query.category || 'all').toLowerCase());
  const searchMatch = loanSearchMatch(req.query.search);
  const dateMatch = loanDateMatch(req.query.from, req.query.to);
  if (searchMatch) Object.assign(match, searchMatch);
  if (dateMatch) Object.assign(match, dateMatch);
  if (req.query.customer) match.customer = req.query.customer;

  const [loans, total, stats] = await Promise.all([
    Loan.find(match)
      .sort(parseLoanSort(req.query.sort))
      .skip((page - 1) * limit)
      .limit(limit),
    Loan.countDocuments(match),
    buildSummary({ search: req.query.search, from: req.query.from, to: req.query.to })
  ]);

  res.json({
    success: true,
    data: {
      loans: await attachPaidDates(loans),
      stats,
      total,
      page,
      pages: Math.ceil(total / limit)
    }
  });
});

/**
 * Customer-grouped loan listing: one row per customer, each with all of their
 * independent product debts (including fully paid history) nested underneath.
 */
exports.grouped = wrapAsync(async (req, res) => {
  await flagOverdue();
  const data = await buildGroupedCustomers({
    search: req.query.search,
    from: req.query.from,
    to: req.query.to,
    customer: req.query.customer,
    category: req.query.category,
    sort: req.query.sort,
    page: req.query.page,
    limit: req.query.limit
  });
  res.json({ success: true, data });
});

exports.summary = wrapAsync(async (req, res) => {
  await flagOverdue();
  const stats = await buildSummary({ search: req.query.search, from: req.query.from, to: req.query.to });
  res.json({ success: true, data: { stats } });
});

/** All recorded loan repayments, including their linked loan/customer/recorder. */
exports.listPayments = wrapAsync(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(200, Number(req.query.limit) || 20);
  const filter = { type: 'LOAN_REPAYMENT' };

  if (req.query.method && req.query.method !== 'ALL') filter.method = req.query.method;
  if (req.query.customer) filter.customer = req.query.customer;
  if (req.query.loan) filter.loan = req.query.loan;
  if (req.query.from || req.query.to) {
    // Prefer the effective payment date, but fall back to createdAt for legacy
    // payments recorded before paymentDate existed.
    const effectiveDate = { $ifNull: ['$paymentDate', '$createdAt'] };
    const dateClauses = [];
    if (req.query.from) dateClauses.push({ $gte: [effectiveDate, new Date(req.query.from)] });
    if (req.query.to) dateClauses.push({ $lte: [effectiveDate, new Date(`${req.query.to}T23:59:59.999Z`)] });
    filter.$expr = { $and: dateClauses };
  }
  if (req.query.search?.trim()) {
    const s = new RegExp(req.query.search.trim(), 'i');
    const loans = await Loan.find({ loanNumber: s }).select('_id').limit(300);
    const or = [
      { paymentNumber: s },
      { customerName: s },
      { reference: s },
      { loanItemName: s }
    ];
    if (loans.length) or.push({ loan: { $in: loans.map((l) => l._id) } });
    filter.$or = or;
  }

  const [payments, total, totals] = await Promise.all([
    Payment.find(filter)
      .populate('customer', 'name phone')
      .populate('loan', 'loanNumber customerName totalAmount outstandingBalance status')
      .populate('receivedBy', 'fullName')
      .sort({ paymentDate: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Payment.countDocuments(filter),
    Payment.aggregate([
      { $match: filter },
      { $group: { _id: '$method', total: { $sum: '$amount' }, count: { $sum: 1 } } }
    ])
  ]);

  const byMethod = Object.fromEntries(totals.map((t) => [t._id, t.total]));
  const totalAmount = totals.reduce((s, t) => s + t.total, 0);

  res.json({
    success: true,
    data: {
      payments,
      total,
      page,
      pages: Math.ceil(total / limit),
      byMethod,
      totalAmount
    }
  });
});

exports.list = wrapAsync(async (req, res) => {
  await flagOverdue();

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Number(req.query.limit) || 20);
  const match = {};

  if (req.query.search?.trim()) {
    const s = new RegExp(req.query.search.trim(), 'i');
    match.$or = [{ customerName: s }, { customerPhone: s }];
  }
  // Filter to customers who have at least one loan with the given status.
  if (req.query.status && req.query.status !== 'ALL') match.status = req.query.status;
  if (req.query.from || req.query.to) {
    match.createdAt = {};
    if (req.query.from) match.createdAt.$gte = new Date(req.query.from);
    if (req.query.to) match.createdAt.$lte = new Date(`${req.query.to}T23:59:59.999Z`);
  }

  const groupStage = {
    _id: '$customer',
    customerName: { $first: '$customerName' },
    customerPhone: { $first: '$customerPhone' },
    loanNumber: { $first: '$loanNumber' },
    status: { $first: '$status' },
    dueDate: { $first: '$dueDate' },
    loanCount: { $sum: 1 },
    totalAmount: { $sum: '$totalAmount' },
    amountPaid: { $sum: '$amountPaid' },
    outstandingBalance: { $sum: '$outstandingBalance' },
    productCount: { $sum: { $size: { $ifNull: ['$items', []] } } },
    latestCreatedAt: { $max: '$createdAt' }
  };

  // All loan transactions belonging to the same customer are grouped into a single summary row.
  const customers = await Loan.aggregate([
    { $match: match },
    { $sort: { createdAt: -1 } },
    { $group: groupStage },
    { $sort: { latestCreatedAt: -1 } },
    { $skip: (page - 1) * limit },
    { $limit: limit }
  ]);

  const [countResult] = await Loan.aggregate([
    { $match: match },
    { $group: groupStage },
    { $group: { _id: null, total: { $sum: 1 } } }
  ]);
  const total = countResult?.total || 0;

  const [stats] = await Loan.aggregate([
    {
      $group: {
        _id: null,
        totalLoans: { $sum: 1 },
        activeCount: { $sum: { $cond: [{ $eq: ['$status', 'ACTIVE'] }, 1, 0] } },
        partialCount: { $sum: { $cond: [{ $eq: ['$status', 'PARTIALLY_PAID'] }, 1, 0] } },
        paidCount: { $sum: { $cond: [{ $eq: ['$status', 'PAID'] }, 1, 0] } },
        overdueCount: { $sum: { $cond: [{ $eq: ['$status', 'OVERDUE'] }, 1, 0] } },
        totalCredit: { $sum: '$totalAmount' },
        totalRepaid: { $sum: '$amountPaid' },
        totalOutstanding: { $sum: '$outstandingBalance' },
        overdueAmount: { $sum: { $cond: [{ $eq: ['$status', 'OVERDUE'] }, '$outstandingBalance', 0] } }
      }
    }
  ]);

  res.json({
    success: true,
    data: {
      customers,
      total,
      page,
      pages: Math.ceil(total / limit),
      stats: stats || {
        totalLoans: 0, activeCount: 0, partialCount: 0, paidCount: 0, overdueCount: 0,
        totalCredit: 0, totalRepaid: 0, totalOutstanding: 0, overdueAmount: 0
      }
    }
  });
});

/** GET /api/loans/customer/:customerId - full loan history grouped for one customer. */
exports.getByCustomer = wrapAsync(async (req, res) => {
  await flagOverdue();
  const customerId = req.params.customerId;

  const loans = await Loan.find({ customer: customerId })
    .populate('customer', 'name phone email address')
    .sort({ createdAt: -1 });
  if (!loans || loans.length === 0) throw new ApiError(404, 'No loans found for this customer.');

  const loanIds = loans.map((l) => l._id);
  const payments = await Payment.find({ loan: { $in: loanIds } })
    .sort({ paymentDate: -1, createdAt: -1 })
    .populate('receivedBy', 'fullName');

  const groups = buildCustomerGroups(loans);
  const group = groups[0] || {
    products: [],
    productCount: 0,
    totalOriginalDebt: 0,
    totalPaid: 0,
    outstandingBalance: 0,
    paidCount: 0,
    partialCount: 0,
    unpaidCount: 0,
    loanCount: 0,
    overallStatus: 'PAID',
    lastBorrowingDate: null,
    overdueCount: 0,
    overdueAmount: 0
  };

  // Attach payments to their exact product debt. A legacy payment with no item
  // index on a single-product loan can be assigned safely; on multi-product
  // loans it is surfaced separately for reconciliation instead of guessing.
  const singleItemIndexByLoan = new Map();
  for (const loan of loans) {
    const active = [];
    (loan.items || []).forEach((item, idx) => {
      if ((item.status || 'UNPAID') !== 'REMOVED') active.push(idx);
    });
    if (active.length === 1) singleItemIndexByLoan.set(String(loan._id), active[0]);
  }

  const paymentsByDebt = new Map();
  const unallocatedPayments = [];
  for (const payment of payments) {
    const loanKey = String(payment.loan?._id || payment.loan || '');
    let idx = payment.loanItemIndex;
    if (idx === undefined || idx === null) {
      if (singleItemIndexByLoan.has(loanKey)) idx = singleItemIndexByLoan.get(loanKey);
      else {
        unallocatedPayments.push(payment);
        continue;
      }
    }
    const key = `${loanKey}:${Number(idx)}`;
    if (!paymentsByDebt.has(key)) paymentsByDebt.set(key, []);
    paymentsByDebt.get(key).push(payment);
  }

  const debts = (group.products || []).map((debt) => ({
    ...debt,
    payments: paymentsByDebt.get(`${String(debt.loanId)}:${debt.itemIndex}`) || []
  }));

  const summary = {
    totalOriginalDebt: group.totalOriginalDebt,
    totalAmount: group.totalOriginalDebt,
    totalPaid: group.totalPaid,
    amountPaid: group.totalPaid,
    outstandingBalance: group.outstandingBalance,
    productCount: group.productCount,
    loanCount: group.loanCount,
    paidCount: group.paidCount,
    partialCount: group.partialCount,
    unpaidCount: group.unpaidCount,
    overallStatus: group.overallStatus,
    lastBorrowingDate: group.lastBorrowingDate,
    overdueCount: group.overdueCount,
    overdueAmount: group.overdueAmount
  };

  const totals = {
    totalAmount: summary.totalOriginalDebt,
    amountPaid: summary.totalPaid,
    outstandingBalance: summary.outstandingBalance,
    loanCount: summary.loanCount,
    productCount: summary.productCount,
    paidCount: summary.paidCount,
    partialCount: summary.partialCount,
    unpaidCount: summary.unpaidCount
  };

  res.json({
    success: true,
    data: {
      customer: loans[0].customer || {
        _id: customerId,
        name: group.customerName,
        phone: group.customerPhone
      },
      loans,
      payments,
      debts,
      unallocatedPayments,
      summary,
      totals
    }
  });
});

exports.getOne = wrapAsync(async (req, res) => {
  const loan = await Loan.findById(req.params.id)
    .populate('sale')
    .populate('order')
    .populate('onDemand')
    .populate('customer', 'name phone email address');
  if (!loan) throw new ApiError(404, 'Loan not found.');
  const Payment = require('../models/Payment');
  const payments = await Payment.find({ loan: loan._id }).sort({ createdAt: -1 }).populate('receivedBy', 'fullName');
  res.json({ success: true, data: { loan, payments } });
});

exports.repay = wrapAsync(async (req, res) => {
  const { amount, method = 'CASH', reference, notes, paymentDate } = req.body;
  const allowed = ['CASH', 'MOMO', 'BANK'];
  if (!allowed.includes(method)) throw new ApiError(400, 'Repayment method must be CASH, MOMO or BANK.');


  const { loan, payment } = await repayLoan({ loanId: req.params.id, amount, method, reference, notes, paymentDate, user: req.user });
  res.status(201).json({
    success: true,
    message: `Repayment recorded (${payment.paymentNumber}). Remaining: ${loan.outstandingBalance.toLocaleString()} RWF`,
    data: { loan, payment }
  });
});

/** Record one payment that is automatically distributed across ALL of the customer's open loans (oldest first). */
exports.payCustomer = wrapAsync(async (req, res) => {
  const { amount, method = 'CASH', reference, notes, paymentDate } = req.body;
  const result = await repayCustomerLoans({
    customerId: req.params.customerId,
    amount,
    method,
    reference,
    notes,
    paymentDate,
    user: req.user
  });
  const remaining = Number(result.customerOutstanding) || 0;
  res.status(201).json({
    success: true,
    message: `Payment of ${result.appliedAmount.toLocaleString()} RWF recorded across ${result.loans.length} loan(s). ` +
      (remaining > 0 ? `Remaining balance: ${remaining.toLocaleString()} RWF` : 'All loan debts are now fully paid off.'),
    data: result
  });
});

exports.cancel = wrapAsync(async (req, res) => {
  const { reason } = req.body;
  if (!reason?.trim()) throw new ApiError(400, 'A cancellation reason is required.');
  const loan = await Loan.findById(req.params.id);
  if (!loan) throw new ApiError(404, 'Loan not found.');
  if (['PAID', 'CANCELLED'].includes(loan.status)) throw new ApiError(400, `Loan is already ${loan.status.toLowerCase()}.`);
  if (loan.outstandingBalance > loan.totalAmount) throw new ApiError(400, 'Cannot cancel a loan that has been over-repaid.');

  // Only the unpaid portion is cancelled; history is preserved.
  const Customer = require('../models/Customer');
  const Sale = require('../models/Sale');
  const session = await Loan.startSession();
  try {
    await session.withTransaction(async () => {
      loan.status = 'CANCELLED';
      loan.cancelReason = reason.trim();
      await loan.save({ session });

      const customer = await Customer.findById(loan.customer).session(session);
      if (customer) {
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance - loan.outstandingBalance);
        await customer.save({ session });
      }

      const sale = await Sale.findById(loan.sale).session(session);
      if (sale) {
        sale.notes = `${sale.notes ? sale.notes + '; ' : ''}Loan ${loan.loanNumber} cancelled (${reason.trim()}).`;
        await sale.save({ session });
      }

      await logAction({
        user: req.user, action: ACTIONS.LOAN_CANCEL, entity: 'Loan', entityId: loan._id,
        description: `Cancelled loan ${loan.loanNumber}. Reason: ${reason.trim()}`,
        details: { cancelledBalance: loan.outstandingBalance },
        session
      });
    });
  } finally {
    session.endSession();
  }

  res.json({ success: true, message: `Loan ${loan.loanNumber} cancelled`, data: { loan } });
});

exports.remove = wrapAsync(async (req, res) => {
  const loan = await Loan.findById(req.params.id);
  if (!loan) throw new ApiError(404, 'Loan not found.');
  if (loan.status === 'PAID') throw new ApiError(400, 'A fully repaid loan cannot be deleted because repayment records are part of the financial audit.');
  const Payment = require('../models/Payment');
  const repayments = await Payment.countDocuments({ loan: loan._id });
  if (repayments > 0) throw new ApiError(400, 'This loan has repayments on record. Cancel it instead (preserves the audit) or delete the parent sale/order/on-demand.');

  const session = await Loan.startSession();
  try {
    await session.withTransaction(async () => {
      const Customer = require('../models/Customer');
      const customer = await Customer.findById(loan.customer).session(session);
      if (customer && ['ACTIVE', 'PARTIALLY_PAID', 'OVERDUE'].includes(loan.status)) {
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance - (loan.outstandingBalance || 0));
        await customer.save({ session });
      }
      await Loan.deleteOne({ _id: loan._id }, { session });
      await logAction({
        user: req.user, action: ACTIONS.LOAN_DELETE, entity: 'Loan', entityId: loan._id,
        description: `Deleted loan ${loan.loanNumber} permanently (${loan.totalAmount} RWF, outstanding ${loan.outstandingBalance} RWF).`
      });
    });
  } finally {
    session.endSession();
  }

  res.json({ success: true, message: `Loan ${loan.loanNumber} deleted permanently and outstanding balance reversed.` });
});

exports.updateDueDate = wrapAsync(async (req, res) => {
  const { dueDate } = req.body;
  if (!dueDate) throw new ApiError(400, 'A new due date is required.');
  const date = new Date(dueDate);
  if (Number.isNaN(date.getTime())) throw new ApiError(400, 'Invalid due date.');
  const loan = await Loan.findById(req.params.id);
  if (!loan) throw new ApiError(404, 'Loan not found.');
  if (['PAID', 'CANCELLED'].includes(loan.status)) throw new ApiError(400, 'Closed loans cannot be edited.');
  const oldDate = loan.dueDate;
  loan.dueDate = date;
  if (loan.status === 'OVERDUE' && date > new Date()) loan.status = loan.amountPaid > 0 ? 'PARTIALLY_PAID' : 'ACTIVE';
  await loan.save();
  await logAction({
    user: req.user, action: ACTIONS.LOAN_UPDATE || 'LOAN_UPDATE', entity: 'Loan', entityId: loan._id,
    description: `Changed due date of ${loan.loanNumber}: ${oldDate?.toISOString().slice(0, 10)} -> ${date.toISOString().slice(0, 10)}.`
  });
  res.json({ success: true, message: 'Due date updated', data: { loan } });
});

/** GET /api/loans/:id/items/:itemIndex - return a single loan item plus its payment history. */
exports.getItem = wrapAsync(async (req, res) => {
  const loan = await Loan.findById(req.params.id).populate('customer', 'name phone email address');
  if (!loan) throw new ApiError(404, 'Loan not found.');
  const metadataChanged = ensureItemMetadata(loan);
  const financialsChanged = normalizeLegacyItems(loan);
  if (metadataChanged || financialsChanged) await loan.save();
  const idx = Number(req.params.itemIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= (loan.items || []).length) {
    throw new ApiError(400, 'Invalid loan item index.');
  }
  const item = loan.items[idx];
  const Payment = require('../models/Payment');
  const payments = await Payment.find({ loan: loan._id, loanItemIndex: idx })
    .sort({ paymentDate: -1, createdAt: -1 })
    .populate('receivedBy', 'fullName');
  res.json({ success: true, data: { loan: { _id: loan._id, loanNumber: loan.loanNumber, customer: loan.customer, customerName: loan.customerName, customerPhone: loan.customerPhone, createdAt: loan.createdAt, items: loan.items }, item: loan.items[idx], payments } });
});

/** PUT /api/loans/:id/items/:itemIndex - edit a single loan product. */
exports.updateItem = wrapAsync(async (req, res) => {
  const { product, quantity, unitPrice } = req.body;
  const { loan } = await updateLoanItem({
    loanId: req.params.id,
    loanItemIndex: req.params.itemIndex,
    updates: { product, quantity, unitPrice },
    user: req.user
  });
  res.json({ success: true, message: 'Loan product updated. Totals recalculated.', data: { loan } });
});

/** POST /api/loans/:id/items/:itemIndex/pay - record a payment for ONE loan product. */
exports.payItem = wrapAsync(async (req, res) => {
  const { amount, method = 'CASH', reference, notes, paymentDate, idempotencyKey } = req.body;
  const { loan, payment, duplicate, customerOutstanding, item } = await repayLoanItem({
    loanId: req.params.id,
    loanItemIndex: req.params.itemIndex,
    amount,
    method,
    reference,
    notes,
    paymentDate,
    idempotencyKey,
    user: req.user
  });
  const remaining = loan ? Number(loan.outstandingBalance) || 0 : 0;
  const message = duplicate
    ? `This payment (${payment.paymentNumber}) was already recorded. No duplicate was created.`
    : `Payment of ${Number(payment.amount).toLocaleString()} RWF recorded for "${payment.loanItemName}". Loan remaining: ${remaining.toLocaleString()} RWF`;
  res.status(duplicate ? 200 : 201).json({
    success: true,
    duplicate: Boolean(duplicate),
    message,
    data: { loan, payment, item, customerOutstanding }
  });
});

/** POST /api/loans/:id/items/:itemIndex/remove - return/remove ONE loan product. */
exports.removeItem = wrapAsync(async (req, res) => {
  const { reason } = req.body;
  const { loan } = await removeLoanItem({
    loanId: req.params.id,
    loanItemIndex: req.params.itemIndex,
    reason,
    user: req.user
  });
  res.json({
    success: true,
    message: `"${loan.items[req.params.itemIndex]?.productName || 'Product'}" removed from the loan. Remaining debt: ${loan.outstandingBalance.toLocaleString()} RWF`,
    data: { loan }
  });
});
