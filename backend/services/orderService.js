const mongoose = require('mongoose');
const Order = require('../models/Order');
const Payment = require('../models/Payment');
const Loan = require('../models/Loan');
const Customer = require('../models/Customer');
const Product = require('../models/Product');
const Sale = require('../models/Sale');
const Setting = require('../models/Setting');
const ApiError = require('../utils/ApiError');
const { nextSequence } = require('../utils/generateCode');
const { createSale, removeSaleRecord, round2, computeItemStatus } = require('./saleService');
const { notify } = require('./notificationService');
const { logAction, ACTIONS } = require('./auditService');

const OPEN_ORDER_STATUSES = ['PENDING', 'PROCESSING', 'CONFIRMED'];
const PROCESSING_ORDER_STATUSES = ['PROCESSING', 'CONFIRMED', 'PARTIALLY_PAID', 'PAID'];
const CLOSED_ORDER_STATUSES = ['COMPLETED', 'CANCELLED'];

const appendStatusHistory = (order, from, to, user, reason, changedAt = new Date()) => {
  if (!order.statusHistory) order.statusHistory = [];
  order.statusHistory.push({
    from,
    to,
    changedBy: user?._id,
    changedAt,
    reason: reason ? String(reason).trim() : undefined
  });
};

const buildOrderItems = async (items) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ApiError(400, 'At least one product line is required.');
  }
  const orderItems = [];
  const products = [];
  for (const item of items) {
    const product = await Product.findById(item.product);
    if (!product) throw new ApiError(404, `Product not found: ${item.product}`);
    const qty = Number(item.quantity);
    if (!qty || qty <= 0) throw new ApiError(400, `Invalid quantity for "${product.name}".`);
    const unitPrice = Number(item.unitPrice ?? product.sellingPrice);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new ApiError(400, `Invalid price for "${product.name}".`);
    const costPriceAtOrder = Number.isFinite(Number(item.costPrice)) && Number(item.costPrice) >= 0
      ? Number(item.costPrice)
      : Number(product.buyingPrice) || 0;
    const totalRevenue = round2(qty * unitPrice);
    const totalCost = round2(costPriceAtOrder * qty);
    orderItems.push({
      product: product._id,
      productName: product.name,
      sku: product.sku,
      quantity: qty,
      unitPrice,
      costPriceAtOrder,
      totalCost,
      totalRevenue,
      profit: round2(totalRevenue - totalCost),
      subtotal: totalRevenue
    });
    products.push(product);
  }
  return { orderItems, products };
};

const assertStockAvailable = (orderItems, products, settings) => {
  if (settings?.allowBackorders) return;
  const byId = new Map(products.map((p) => [String(p._id), p]));
  for (const item of orderItems) {
    const product = byId.get(String(item.product));
    if (!product) continue;
    const available = Number(product.quantity) || 0;
    if (Number(item.quantity) > available) {
      throw new ApiError(
        400,
        `Only ${available} unit(s) of "${product.name}" are in stock. Enable backorders in settings to order more.`
      );
    }
  }
};

const normalizeDiscount = (discount, subtotal) => {
  const value = Number(discount) || 0;
  if (value < 0) throw new ApiError(400, 'Discount cannot be negative.');
  if (value > subtotal + 0.001) throw new ApiError(400, 'Discount cannot exceed the order subtotal.');
  return round2(Math.min(value, subtotal));
};

/**
 * Creates an order with cost/profit snapshots and per-line editable prices.
 * Orders stay in the Orders section until paid and converted into a sale.
 * Creating an order never deducts stock and never creates a sale.
 */
const createOrder = async ({ payload, user }) => {
  const { customer: customerId, items, expectedDeliveryDate, notes, discount } = payload;
  if (!customerId) throw new ApiError(400, 'Customer is required.');
  const customer = await Customer.findById(customerId);
  if (!customer) throw new ApiError(404, 'Customer not found.');

  const { orderItems, products } = await buildOrderItems(items);
  const settings = await Setting.getSettings();
  assertStockAvailable(orderItems, products, settings);

  const subtotal = round2(orderItems.reduce((s, i) => s + i.subtotal, 0));
  const discountValue = normalizeDiscount(discount, subtotal);
  const total = round2(subtotal - discountValue);
  const totalCost = round2(orderItems.reduce((s, i) => s + i.totalCost, 0));
  const totalProfit = round2(total - totalCost);

  const session = await Order.startSession();
  let order;
  try {
    await session.withTransaction(async () => {
      const orderNumber = await nextSequence('orderNumber', 'ORD', session);
      [order] = await Order.create([{
        orderNumber,
        customer: customerId,
        customerName: customer.name,
        customerPhone: customer.phone,
        items: orderItems,
        subtotal,
        discount: discountValue,
        total,
        totalCost,
        totalProfit,
        amountPaid: 0,
        balance: total,
        status: 'PENDING',
        statusHistory: [{
          from: undefined,
          to: 'PENDING',
          changedBy: user._id,
          changedAt: new Date(),
          reason: 'Order created'
        }],
        expectedDeliveryDate: expectedDeliveryDate || undefined,
        notes,
        createdBy: user._id
      }], { session });

      await notify({
        type: 'NEW_ORDER',
        title: 'New Order',
        message: `${order.orderNumber}: ${customer.name} ordered ${orderItems.length} product(s), total ${total.toLocaleString()} RWF.`,
        link: `/orders/${order._id}`,
        meta: { orderId: order._id },
        session
      });

      await logAction({
        user, action: ACTIONS.ORDER_CREATE, entity: 'Order', entityId: order._id,
        description: `Created order ${order.orderNumber} for ${customer.name} (${total} RWF).`,
        session
      });
    });
  } finally {
    session.endSession();
  }

  return order;
};

/**
 * Updates an editable (not yet paid/converted) order in place. Stock is not moved because
 * orders do not reserve or deduct inventory until they are converted into a sale.
 */
const updateOrder = async ({ orderId, payload, user }) => {
  const order = await Order.findById(orderId);
  if (!order) throw new ApiError(404, 'Order not found.');
  if (CLOSED_ORDER_STATUSES.includes(order.status)) {
    throw new ApiError(400, `This order is already ${order.status.toLowerCase()} and cannot be edited.`);
  }
  if (order.sale) throw new ApiError(400, 'This order has been converted to a sale and cannot be edited.');
  if (!OPEN_ORDER_STATUSES.includes(order.status)) {
    throw new ApiError(400, 'Orders that already have payments cannot be edited. Adjust the payment records instead.');
  }

  const session = await Order.startSession();
  try {
    await session.withTransaction(async () => {
      let customer = await Customer.findById(order.customer).session(session);
      if (!customer) throw new ApiError(404, 'Customer not found.');
      if (payload.customer && String(payload.customer) !== String(order.customer)) {
        customer = await Customer.findById(payload.customer).session(session);
        if (!customer) throw new ApiError(404, 'Customer not found.');
        order.customer = customer._id;
      }
      order.customerName = customer.name;
      order.customerPhone = customer.phone;

      let subtotal;
      if (Array.isArray(payload.items) && payload.items.length > 0) {
        const { orderItems, products } = await buildOrderItems(payload.items);
        const settings = await Setting.getSettings();
        assertStockAvailable(orderItems, products, settings);
        order.items = orderItems;
        subtotal = round2(orderItems.reduce((s, i) => s + i.subtotal, 0));
        order.totalCost = round2(orderItems.reduce((s, i) => s + i.totalCost, 0));
      } else {
        subtotal = round2(order.items.reduce((s, i) => s + Number(i.subtotal || 0), 0));
        order.totalCost = round2(order.items.reduce((s, i) => s + Number(i.totalCost || 0), 0));
      }

      order.subtotal = subtotal;
      order.discount = normalizeDiscount(
        payload.discount !== undefined ? payload.discount : order.discount,
        subtotal
      );
      order.total = round2(subtotal - order.discount);
      order.totalProfit = round2(order.total - order.totalCost);
      order.amountPaid = 0;
      order.balance = order.total;
      if (payload.expectedDeliveryDate !== undefined) {
        order.expectedDeliveryDate = payload.expectedDeliveryDate || undefined;
      }
      if (payload.notes !== undefined) order.notes = payload.notes;

      await order.save({ session });

      await logAction({
        user, action: ACTIONS.ORDER_UPDATE || 'ORDER_UPDATE', entity: 'Order', entityId: order._id,
        description: `Updated order ${order.orderNumber} (${order.items.length} product line(s), total ${order.total} RWF).`,
        details: { total: order.total, discount: order.discount },
        session
      });
    });
  } finally {
    session.endSession();
  }

  return order;
};

/**
 * Builds the per-product loan lines for an order, spreading any order discount proportionally
 * across the products so the lines add up exactly to the order total. Without this, the
 * pre-discount subtotal would drift away from the real order balance whenever a repayment
 * recalculates the loan from its items.
 */
const buildOrderLoanItems = (order, paidAmount) => {
  const lines = order.items.map((i) => round2(Number(i.quantity) * Number(i.unitPrice)));
  const rawSubtotal = round2(lines.reduce((sum, value) => sum + value, 0));
  const targetTotal = round2(Number(order.total) || 0);
  const targetPaid = round2(Math.min(Math.max(0, Number(paidAmount) || 0), targetTotal));
  const totalFactor = rawSubtotal > 0 ? Math.min(1, targetTotal / rawSubtotal) : 1;
  const paidRatio = targetTotal > 0 ? Math.min(1, targetPaid / targetTotal) : 0;

  let allocatedTotal = 0;
  let allocatedPaid = 0;

  return order.items.map((i, idx) => {
    const isLast = idx === order.items.length - 1;
    const itemTotal = isLast ? round2(targetTotal - allocatedTotal) : round2(lines[idx] * totalFactor);
    const itemPaid = isLast
      ? round2(targetPaid - allocatedPaid)
      : round2(itemTotal * paidRatio);
    allocatedTotal = round2(allocatedTotal + itemTotal);
    allocatedPaid = round2(allocatedPaid + itemPaid);
    const paid = round2(Math.max(0, Math.min(itemPaid, itemTotal)));
    return {
      product: i.product,
      productName: i.productName,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      totalAmount: itemTotal,
      amountPaid: paid,
      outstandingBalance: round2(Math.max(0, itemTotal - paid)),
      status: computeItemStatus(itemTotal, paid)
    };
  });
};

/**
 * Converts a fully-paid order into a completed sale inside the caller's transaction.
 * - `customerAccountingDone`: true when the caller already handled customer totalPaid/outstanding
 *   (e.g. the loan-repayment path), so only totalPurchases is added here.
 * - Settles any open order-linked loan.
 */
const finalizeOrder = async ({ order, session, user, customerAccountingDone = false }) => {
  const previousStatus = order.status;
  const settings = await Setting.getSettings();
  const salePayload = {
    customer: order.customer,
    items: order.items.map((i) => ({
      product: i.product,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      costPrice: i.costPriceAtOrder
    })),
    paymentMethod: order.paymentMethod || 'CASH',
    amountPaid: order.total,
    paymentReference: order.paymentReference,
    discount: Number(order.discount) || 0,
    dueDate: undefined,
    notes: `Fulfilled from order ${order.orderNumber}`,
    order: order._id,
    saleType: 'ORDER',
    skipCustomerAggregates: true,
    skipPaymentRecord: true
  };
  const sale = await createSale({ payload: salePayload, user });
  void settings;

  order.sale = sale._id;
  order.status = 'COMPLETED';
  order.completedAt = new Date();
  appendStatusHistory(
    order,
    previousStatus,
    'COMPLETED',
    user,
    'Order fully paid and converted to sale',
    order.completedAt
  );
  await order.save({ session });

  // Settle any order-linked loan created by earlier partial payments (or repayments).
  const loan = await Loan.findOne({ order: order._id, status: { $nin: ['PAID', 'CANCELLED'] } }).session(session);
  if (loan) {
    for (const item of loan.items) {
      const itemTotal = round2(Number(item.totalAmount) || Number(item.quantity) * Number(item.unitPrice));
      item.totalAmount = itemTotal;
      item.amountPaid = itemTotal;
      item.outstandingBalance = 0;
      item.status = 'PAID';
      item.updatedAt = new Date();
    }
    loan.amountPaid = loan.totalAmount;
    loan.outstandingBalance = 0;
    loan.status = 'PAID';
    loan.paidAt = loan.paidAt || new Date();
    await loan.save({ session });
  }

  const customer = await Customer.findById(order.customer).session(session);
  if (customer) {
    if (!customerAccountingDone) {
      // Direct-payment path handled customer totals in payOrder; here we settle outstanding.
      customer.outstandingBalance = Math.max(0, customer.outstandingBalance - order.balance);
    }
    customer.totalPurchases += order.total;
    await customer.save({ session });
  }

  await notify({
    type: 'NEW_SALE',
    title: 'Order Completed',
    message: `${order.orderNumber} paid in full and converted to sale ${sale.saleNumber}.`,
    link: `/sales/${sale._id}`,
    meta: { orderId: order._id, saleId: sale._id },
    session
  });

  return sale;
};

/**
 * Records a payment against an order.
 * - If the order becomes fully paid, it is converted into a completed sale (no duplicates).
 * - If partially paid, the order stays open as PARTIALLY_PAID and the outstanding balance is
 *   tracked on the customer via an order-linked loan.
 */
const payOrder = async ({ orderId, amount, method, reference, notes, user }) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const order = await Order.findById(orderId).session(session);
      if (!order) throw new ApiError(404, 'Order not found.');
      if (CLOSED_ORDER_STATUSES.includes(order.status)) {
        throw new ApiError(400, `This order is already ${order.status.toLowerCase()}.`);
      }
      if (order.sale) throw new ApiError(400, 'This order has already been converted to a sale.');

      const payAmount = Number(amount);
      if (!payAmount || payAmount <= 0) throw new ApiError(400, 'Payment amount must be greater than zero.');
      if (payAmount > order.balance + 0.001) {
        throw new ApiError(400, `Payment exceeds the outstanding balance of ${order.balance.toLocaleString()} RWF.`);
      }
      if (!['CASH', 'MOMO', 'BANK'].includes(method)) throw new ApiError(400, 'Payment method must be CASH, MOMO or BANK.');

      const previousOverdue = order.balance;
      const previousStatus = order.status;
      order.amountPaid = round2((order.amountPaid || 0) + payAmount);
      order.balance = round2(Math.max(0, order.total - order.amountPaid));
      order.paymentMethod = method;
      order.paymentReference = reference;

      const paymentNumber = await nextSequence('paymentNumber', 'PAY', session);
      await Payment.create(
        [
          {
            paymentNumber,
            amount: payAmount,
            method,
            reference,
            type: 'ORDER_PAYMENT',
            order: order._id,
            customer: order.customer,
            customerName: order.customerName,
            receivedBy: user._id,
            notes: notes || `Payment toward order ${order.orderNumber}`
          }
        ],
        { session }
      );

      const customer = await Customer.findById(order.customer).session(session);
      if (!customer) throw new ApiError(404, 'Customer not found.');

      let sale = null;

      if (order.balance <= 0.001) {
        // FULLY PAID -> convert to sale inside the same transaction.
        sale = await finalizeOrder({ order, session, user });
        // Customer aggregates: this final payment + the order's full value.
        // totalPaid only increases by the last instalment (earlier ones were already recorded).
        customer.totalPaid += payAmount;
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance - previousOverdue);
        await customer.save({ session });
      } else {
        // PARTIAL -> keep order open, record outstanding via order-linked loan.
        order.status = 'PARTIALLY_PAID';
        if (previousStatus !== 'PARTIALLY_PAID') {
          appendStatusHistory(order, previousStatus, 'PARTIALLY_PAID', user, 'Partial payment recorded');
        }
        let loan = await Loan.findOne({ order: order._id, status: { $nin: ['PAID', 'CANCELLED'] } }).session(session);
        const loanPrevOutstanding = loan ? loan.outstandingBalance : 0;
        if (!loan) {
          const loanNumber = await nextSequence('loanNumber', 'LN', session);
          const settings = await Setting.getSettings();
          const finalDueDate = new Date(Date.now() + (settings.defaultDueDays || 30) * 86400000);
          loan = await Loan.create(
            [
              {
                loanNumber,
                customer: order.customer,
                customerName: customer.name,
                customerPhone: customer.phone,
                order: order._id,
                orderNumber: order.orderNumber,
                items: buildOrderLoanItems(order, order.amountPaid),
                totalAmount: order.total,
                amountPaid: order.amountPaid,
                outstandingBalance: order.balance,
                dueDate: finalDueDate,
                status: 'PARTIALLY_PAID',
                createdBy: user._id
              }
            ],
            { session }
          );
        } else {
          loan.items = buildOrderLoanItems(order, order.amountPaid);
          loan.totalAmount = order.total;
          loan.amountPaid = order.amountPaid;
          loan.outstandingBalance = order.balance;
          if (loan.amountPaid > 0) loan.status = 'PARTIALLY_PAID';
          await loan.save({ session });
        }

        customer.totalPaid += payAmount;
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance + order.balance - loanPrevOutstanding);
        await customer.save({ session });
      }

      await order.save({ session });

      await notify({
        type: order.balance <= 0.001 ? 'NEW_SALE' : 'LOAN_REPAYMENT',
        title: order.balance <= 0.001 ? 'Order Completed' : 'Order Payment Received',
        message: order.balance <= 0.001
          ? `${order.orderNumber} paid in full and converted to sale ${sale ? sale.saleNumber : ''}.`
          : `${order.orderNumber}: received ${payAmount.toLocaleString()} RWF. Outstanding: ${order.balance.toLocaleString()} RWF.`,
        link: `/orders/${order._id}`,
        meta: { orderId: order._id, saleId: sale?._id },
        session
      });

      await logAction({
        user,
        action: order.balance <= 0.001 ? ACTIONS.ORDER_FULFILL : ACTIONS.ORDER_PAYMENT,
        entity: 'Order',
        entityId: order._id,
        description: order.balance <= 0.001
          ? `Order ${order.orderNumber} fully paid (${payAmount} RWF) and converted to sale ${sale ? sale.saleNumber : '-'}.`
          : `Partial payment ${payAmount} RWF on ${order.orderNumber}. Balance ${order.balance.toLocaleString()} RWF.`,
        details: { paymentNumber, amount: payAmount, method, balance: order.balance },
        session
      });

      result = { order, sale };
    });
    return result;
  } finally {
    session.endSession();
  }
};

/**
 * Manually updates an order's workflow status with guarded transitions.
 * Completion is only allowed once the order has been paid and converted into a sale; cancelling
 * is delegated to cancelOrder so stock/financial effects are handled consistently.
 */
const changeOrderStatus = async ({ orderId, status, reason, user }) => {
  const target = status === 'CONFIRMED' ? 'PROCESSING' : status;
  if (!['PENDING', 'PROCESSING', 'COMPLETED', 'CANCELLED'].includes(target)) {
    throw new ApiError(400, 'Invalid order status. Use Pending, Processing, Completed or Cancelled.');
  }
  if (target === 'CANCELLED') {
    return cancelOrder({ orderId, reason: reason || 'Cancelled by user', user });
  }

  const order = await Order.findById(orderId);
  if (!order) throw new ApiError(404, 'Order not found.');
  if (CLOSED_ORDER_STATUSES.includes(order.status)) {
    throw new ApiError(400, `This order is already ${order.status.toLowerCase()}.`);
  }

  const allowed = {
    PENDING: ['PROCESSING'],
    PROCESSING: ['COMPLETED'],
    CONFIRMED: ['PROCESSING', 'COMPLETED'],
    PARTIALLY_PAID: ['COMPLETED'],
    PAID: ['COMPLETED']
  };
  const permitted = allowed[order.status] || [];
  if (!permitted.includes(target)) {
    throw new ApiError(400, `An order cannot move from ${order.status.replace(/_/g, ' ')} to ${target}.`);
  }
  if (target === 'COMPLETED' && !order.sale) {
    throw new ApiError(400, 'Record the outstanding payment (or convert to sale) before completing this order.');
  }

  const previous = order.status;
  order.status = target;
  if (target === 'PROCESSING') order.processingAt = new Date();
  if (target === 'COMPLETED') order.completedAt = new Date();
  appendStatusHistory(order, previous, target, user, reason);
  await order.save();

  await logAction({
    user,
    action: ACTIONS.ORDER_STATUS_UPDATE || 'ORDER_STATUS_UPDATE',
    entity: 'Order',
    entityId: order._id,
    description: `Order ${order.orderNumber} status ${previous} -> ${target}${reason ? ` (${reason})` : ''}.`,
    details: { from: previous, to: target, reason },
  });

  return order;
};

/** Cancels an order and reverses any recorded outstanding balance. */
const cancelOrder = async ({ orderId, reason, user }) => {
  const order = await Order.findById(orderId);
  if (!order) throw new ApiError(404, 'Order not found.');
  if (CLOSED_ORDER_STATUSES.includes(order.status)) {
    throw new ApiError(400, `Only open orders can be cancelled. This one is ${order.status}.`);
  }
  if (order.sale) throw new ApiError(400, 'This order has already been converted to a sale.');

  const session = await Order.startSession();
  try {
    await session.withTransaction(async () => {
      const previous = order.status;
      order.status = 'CANCELLED';
      order.cancelledAt = new Date();
      order.cancelledBy = user._id;
      order.cancelReason = reason;
      order.notes = `${order.notes ? order.notes + '; ' : ''}Cancelled: ${reason}`;
      appendStatusHistory(order, previous, 'CANCELLED', user, reason, order.cancelledAt);
      await order.save({ session });

      const loans = await Loan.find({ order: order._id, status: { $nin: ['PAID', 'CANCELLED'] } }).session(session);
      let outstandingToReverse = 0;
      for (const loan of loans) {
        outstandingToReverse += loan.outstandingBalance;
        loan.status = 'CANCELLED';
        loan.cancelReason = `Order ${order.orderNumber} cancelled`;
        await loan.save({ session });
      }

      const customer = await Customer.findById(order.customer).session(session);
      if (customer) {
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance - outstandingToReverse);
        await customer.save({ session });
      }

      await logAction({
        user, action: ACTIONS.ORDER_CANCEL, entity: 'Order', entityId: order._id,
        description: `Cancelled order ${order.orderNumber}. Reason: ${reason}`,
        session
      });
    });
  } finally {
    session.endSession();
  }

  return order;
};

/** Permanently deletes an order and reverses every effect it caused.
 *  - If converted into a sale, the sale (stock, payments, loans) is fully removed too.
 *  - Deletes the order's payments (ORDER_PAYMENT) and order-linked loans + repayments.
 *  - Reverses customer totals (totalPaid / outstanding; totalPurchases via the sale removal). */
const deleteOrder = async ({ orderId, user }) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const order = await Order.findById(orderId).session(session);
      if (!order) throw new ApiError(404, 'Order not found.');

      let salePaymentsTotal = 0;
      if (order.sale) {
        const sale = await Sale.findById(order.sale).session(session);
        if (sale) {
          const oldTotal = sale.total;
          const removed = await removeSaleRecord({ sale, session, user });
          salePaymentsTotal = removed.payments.reduce((s, p) => s + p.amount, 0);
          if (order.status !== 'CANCELLED') {
            const customer = await Customer.findById(order.customer).session(session);
            if (customer) {
              customer.totalPurchases = Math.max(0, customer.totalPurchases - oldTotal);
              await customer.save({ session });
            }
          }
        }
      }

      const loans = await Loan.find({ order: order._id }).session(session);
      const loanIds = loans.map((l) => l._id);
      const payments = await Payment.find({
        $or: [{ order: order._id }, { loan: { $in: loanIds } }]
      }).session(session);

      const customer = await Customer.findById(order.customer).session(session);
      if (customer) {
        if (order.status !== 'CANCELLED') {
          const openOutstanding = loans.reduce((s, l) => s + (l.outstandingBalance || 0), 0);
          customer.outstandingBalance = Math.max(0, customer.outstandingBalance - openOutstanding);
        }
        // The money actually collected toward this order: its own payments, the deleted sale's
        // payments (incl. sale-loan repayments) and order-loan repayments.
        const paidToReverse = salePaymentsTotal + payments.reduce((s, p) => s + p.amount, 0);
        customer.totalPaid = Math.max(0, customer.totalPaid - paidToReverse);
        await customer.save({ session });
      }

      for (const p of payments) await p.deleteOne({ session });
      for (const l of loans) await l.deleteOne({ session });
      await order.deleteOne({ session });

      await logAction({
        user,
        action: ACTIONS.ORDER_DELETE,
        entity: 'Order',
        entityId: order._id,
        description: `Deleted order ${order.orderNumber} permanently. Payments, loans and linked sale reversed.`
      });

      result = order;
    });
    return result;
  } finally {
    session.endSession();
  }
};

module.exports = {
  createOrder,
  updateOrder,
  payOrder,
  changeOrderStatus,
  cancelOrder,
  finalizeOrder,
  deleteOrder,
  PROCESSING_ORDER_STATUSES,
  OPEN_ORDER_STATUSES
};
