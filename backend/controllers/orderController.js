const Order = require('../models/Order');
const Payment = require('../models/Payment');
const Customer = require('../models/Customer');
const ApiError = require('../utils/ApiError');
const mongoose = require('mongoose');
const {
  createOrder,
  updateOrder,
  payOrder,
  changeOrderStatus,
  cancelOrder,
  deleteOrder,
  finalizeOrder,
  PROCESSING_ORDER_STATUSES
} = require('../services/orderService');
const { wrapAsync } = require('../middleware/errorHandler');

const STATUS_BUCKETS = {
  PENDING: ['PENDING'],
  PROCESSING: PROCESSING_ORDER_STATUSES,
  COMPLETED: ['COMPLETED'],
  CANCELLED: ['CANCELLED']
};

const SORTS = {
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  orderNumber: 'orderNumber',
  total: 'total',
  balance: 'balance',
  status: 'status',
  expectedDeliveryDate: 'expectedDeliveryDate',
  customerName: 'customerName'
};

const parseSort = (value) => {
  const [key, direction] = String(value || 'createdAt_desc').split('_');
  const field = SORTS[key] || 'createdAt';
  return { [field]: direction === 'asc' ? 1 : -1 };
};

const getStats = async () => {
  const [stats] = await Order.aggregate([
    { $match: {} },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        pending: { $sum: { $cond: [{ $eq: ['$status', 'PENDING'] }, 1, 0] } },
        processing: { $sum: { $cond: [{ $in: ['$status', PROCESSING_ORDER_STATUSES] }, 1, 0] } },
        completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
        cancelled: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
        value: { $sum: '$total' },
        completedValue: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, '$total', 0] } },
        outstanding: { $sum: '$balance' },
        totalQuantity: { $sum: { $sum: '$items.quantity' } },
        paidCount: { $sum: { $cond: [{ $lte: ['$balance', 0.001] }, 1, 0] } },
        partiallyPaidCount: { $sum: { $cond: [{ $and: [{ $gt: ['$amountPaid', 0.001] }, { $gt: ['$balance', 0.001] }] }, 1, 0] } },
        unpaidCount: { $sum: { $cond: [{ $lte: ['$amountPaid', 0.001] }, 1, 0] } }
      }
    }
  ]);
  return stats || {
    total: 0, pending: 0, processing: 0, completed: 0, cancelled: 0,
    value: 0, completedValue: 0, outstanding: 0, totalQuantity: 0,
    paidCount: 0, partiallyPaidCount: 0, unpaidCount: 0
  };
};

exports.list = wrapAsync(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Number(req.query.limit) || 20);
  const filter = {};

  if (req.query.status && req.query.status !== 'ALL') {
    const requested = String(req.query.status).toUpperCase();
    filter.status = STATUS_BUCKETS[requested] ? { $in: STATUS_BUCKETS[requested] } : requested;
  }
  if (req.query.customer) filter.customer = req.query.customer;
  if (req.query.from || req.query.to) {
    filter.createdAt = {};
    if (req.query.from) filter.createdAt.$gte = new Date(req.query.from);
    if (req.query.to) filter.createdAt.$lte = new Date(`${req.query.to}T23:59:59.999Z`);
  }
  if (req.query.search?.trim()) {
    const s = new RegExp(req.query.search.trim(), 'i');
    const customers = await Customer.find({ $or: [{ name: s }, { phone: s }] }).select('_id').limit(300);
    const or = [
      { orderNumber: s },
      { customerName: s },
      { customerPhone: s },
      { 'items.productName': s }
    ];
    if (customers.length) or.push({ customer: { $in: customers.map((c) => c._id) } });
    filter.$or = or;
  }

  const [orders, total, stats] = await Promise.all([
    Order.find(filter)
      .populate('customer', 'name phone')
      .populate('createdBy', 'fullName')
      .populate('sale', 'saleNumber')
      .sort(parseSort(req.query.sort))
      .skip((page - 1) * limit)
      .limit(limit),
    Order.countDocuments(filter),
    getStats()
  ]);

  res.json({
    success: true,
    data: {
      orders,
      stats,
      total,
      page,
      pages: Math.ceil(total / limit)
    }
  });
});

exports.stats = wrapAsync(async (_req, res) => {
  const stats = await getStats();
  res.json({ success: true, data: { stats } });
});

exports.getOne = wrapAsync(async (req, res) => {
  const order = await Order.findById(req.params.id)
    .populate('customer', 'name phone email address')
    .populate('createdBy', 'fullName')
    .populate('sale', 'saleNumber status total amountPaid balance createdAt')
    .populate('statusHistory.changedBy', 'fullName')
    .populate('cancelledBy', 'fullName');
  if (!order) throw new ApiError(404, 'Order not found.');
  const payments = await Payment.find({ order: order._id })
    .sort({ createdAt: -1 })
    .populate('receivedBy', 'fullName');
  res.json({ success: true, data: { order, payments } });
});

exports.create = wrapAsync(async (req, res) => {
  const order = await createOrder({ payload: req.body, user: req.user });
  const populated = await Order.findById(order._id).populate('customer', 'name phone');
  res.status(201).json({ success: true, message: `Order ${order.orderNumber} created`, data: { order: populated } });
});

exports.update = wrapAsync(async (req, res) => {
  const order = await updateOrder({ orderId: req.params.id, payload: req.body, user: req.user });
  const populated = await Order.findById(order._id).populate('customer', 'name phone');
  res.json({ success: true, message: `Order ${order.orderNumber} updated`, data: { order: populated } });
});

/** Records a payment against the order. Fully paid orders are converted into a sale automatically. */
exports.pay = wrapAsync(async (req, res) => {
  const { amount, method = 'CASH', reference, notes } = req.body;
  if (!amount) throw new ApiError(400, 'Payment amount is required.');
  const { order, sale } = await payOrder({
    orderId: req.params.id,
    amount,
    method,
    reference,
    notes,
    user: req.user
  });
  if (sale) {
    return res.status(201).json({
      success: true,
      message: `Order ${order.orderNumber} fully paid and converted to sale ${sale.saleNumber}.`,
      data: { order, sale }
    });
  }
  res.status(201).json({
    success: true,
    message: `Payment recorded on ${order.orderNumber}. Outstanding: ${order.balance.toLocaleString()} RWF.`,
    data: { order }
  });
});

/** Backwards-compatible alias: converts a fully-paid open order into a completed sale. */
exports.convertToSale = wrapAsync(async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (!order) throw new ApiError(404, 'Order not found.');
  if (order.sale) throw new ApiError(400, 'Order already converted to sale.');
  if (['CANCELLED', 'COMPLETED'].includes(order.status)) throw new ApiError(400, `Order is already ${order.status}.`);

  // The order balance is authoritative: pay the remaining value (legacy orders had no balance field).
  const remaining = Math.max(0, order.total - (order.amountPaid || 0));
  if (remaining <= 0.001 && req.body.amountPaid === undefined) {
    // Already fully paid (legacy orders) — just create the sale and mark the order completed.
    const session = await mongoose.startSession();
    try {
      let sale;
      let updated;
      await session.withTransaction(async () => {
        updated = await Order.findById(order._id).session(session);
        if (!updated) throw new ApiError(404, 'Order not found.');
        if (updated.sale) throw new ApiError(400, 'Order already converted to sale.');
        sale = await finalizeOrder({ order: updated, session, user: req.user });
      });
      return res.status(201).json({
        success: true,
        message: `Order fulfilled as sale ${sale.saleNumber}`,
        data: { sale, order: updated }
      });
    } finally {
      session.endSession();
    }
  }
  if (remaining > 0.001 && !req.body.amountPaid) {
    throw new ApiError(400, `Record the outstanding payment of ${remaining.toLocaleString()} RWF (amountPaid) to fulfill this order.`);
  }

  const amount = req.body.amountPaid !== undefined ? Math.min(Number(req.body.amountPaid), remaining) : remaining;
  const { order: updated, sale } = await payOrder({
    orderId: order._id,
    amount,
    method: req.body.paymentMethod === 'LOAN' || req.body.paymentMethod === 'CREDIT' ? 'CASH' : (req.body.paymentMethod || 'CASH'),
    reference: req.body.paymentReference || order.paymentReference,
    notes: `Fulfilled from order ${order.orderNumber}`,
    user: req.user
  });
  res.status(201).json({ success: true, message: `Order fulfilled as sale ${sale.saleNumber}`, data: { sale, order: updated } });
});

exports.updateStatus = wrapAsync(async (req, res) => {
  const { status, reason } = req.body;
  if (!status) throw new ApiError(400, 'A new status is required.');
  const order = await changeOrderStatus({ orderId: req.params.id, status, reason, user: req.user });
  res.json({ success: true, message: `Order ${order.orderNumber} marked ${order.status}`, data: { order } });
});

exports.cancel = wrapAsync(async (req, res) => {
  const { reason } = req.body;
  if (!reason?.trim()) throw new ApiError(400, 'A cancellation reason is required.');
  const order = await cancelOrder({ orderId: req.params.id, reason: reason.trim(), user: req.user });
  res.json({ success: true, message: `Order ${order.orderNumber} cancelled`, data: { order } });
});

exports.remove = wrapAsync(async (req, res) => {
  const order = await deleteOrder({ orderId: req.params.id, user: req.user });
  res.json({ success: true, message: `Order ${order.orderNumber} deleted permanently. Payments, loans and the linked sale were reversed.` });
});

/** GET /api/orders/reports - aggregated order reporting data. */
exports.report = wrapAsync(async (req, res) => {
  const from = req.query.from ? new Date(req.query.from) : new Date(Date.now() - 365 * 86400000);
  const to = req.query.to ? new Date(`${req.query.to}T23:59:59.999Z`) : new Date();

  const [stats, statusBreakdown, monthly, topCustomers, topProducts] = await Promise.all([
    getStats(),
    Order.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 }, value: { $sum: '$total' }, outstanding: { $sum: '$balance' } } },
      { $sort: { count: -1 } }
    ]),
    Order.aggregate([
      { $match: { createdAt: { $gte: from, $lte: to } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
          count: { $sum: 1 },
          value: { $sum: '$total' },
          cancelled: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } }
        }
      },
      { $sort: { _id: 1 } }
    ]),
    Order.aggregate([
      { $match: { status: { $ne: 'CANCELLED' }, createdAt: { $gte: from, $lte: to } } },
      {
        $group: {
          _id: '$customer',
          name: { $first: '$customerName' },
          phone: { $first: '$customerPhone' },
          count: { $sum: 1 },
          value: { $sum: '$total' },
          outstanding: { $sum: '$balance' }
        }
      },
      { $sort: { value: -1 } },
      { $limit: 10 }
    ]),
    Order.aggregate([
      { $match: { status: { $ne: 'CANCELLED' }, createdAt: { $gte: from, $lte: to } } },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.productName',
          quantity: { $sum: '$items.quantity' },
          value: { $sum: '$items.subtotal' }
        }
      },
      { $sort: { value: -1 } },
      { $limit: 10 }
    ])
  ]);

  // Fill missing legacy customer names from the customers collection.
  const missing = topCustomers.filter((c) => !c.name).map((c) => c._id);
  if (missing.length) {
    const customers = await Customer.find({ _id: { $in: missing } }).select('name phone');
    const byId = new Map(customers.map((c) => [String(c._id), c]));
    topCustomers.forEach((c) => {
      const found = byId.get(String(c._id));
      if (found) {
        c.name = found.name;
        c.phone = found.phone;
      }
    });
  }

  res.json({
    success: true,
    data: {
      stats,
      statusBreakdown,
      monthly,
      topCustomers,
      topProducts,
      range: { from, to }
    }
  });
});
