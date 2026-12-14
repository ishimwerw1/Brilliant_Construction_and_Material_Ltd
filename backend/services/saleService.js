const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const Customer = require('../models/Customer');
const Product = require('../models/Product');
const Payment = require('../models/Payment');
const Loan = require('../models/Loan');
const Setting = require('../models/Setting');
const ApiError = require('../utils/ApiError');
const { nextSequence } = require('../utils/generateCode');
const { applyStockMovement } = require('./stockService');
const { notify } = require('./notificationService');
const { logAction, ACTIONS } = require('./auditService');

const computeStatus = (total, paid) => {
  if (paid <= 0) return 'UNPAID';
  if (paid >= total - 0.001) return 'PAID';
  return 'PARTIALLY_PAID';
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const itemTotal = (it) => Number(it.totalAmount) || (Number(it.unitPrice) * Number(it.quantity));

const computeItemStatus = (total, paid) => {
  if ((Number(paid) || 0) <= 0) return 'UNPAID';
  if (Number(paid) >= (Number(total) || 0) - 0.001) return 'PAID';
  return 'PARTIALLY_PAID';
};

/** Legacy records used ACTIVE for an untouched item; present-day UI uses UNPAID. */
const normalizeItemStatus = (status) => (status === 'ACTIVE' ? 'UNPAID' : status);

/**
 * Ensures every loan item carries the traceability metadata required by the
 * customer-grouped debts UI. Only fills in missing values and never invents a
 * payment allocation, so historical records stay untouched.
 */
const ensureItemMetadata = (loan) => {
  let changed = false;
  (loan.items || []).forEach((item, idx) => {
    if (!item.borrowedAt) {
      item.borrowedAt = item.createdAt || loan.createdAt || new Date();
      changed = true;
    }
    if (item.saleItemIndex === undefined || item.saleItemIndex === null) {
      item.saleItemIndex = idx;
      changed = true;
    }
    if (item.status === 'ACTIVE') {
      item.status = 'UNPAID';
      changed = true;
    }
  });
  return changed;
};

/**
 * Recalculates the loan-level financials (totalAmount / amountPaid / outstandingBalance / status)
 * from its individual items. Only active items are counted; returned/removed items drop out of the
 * loan entirely (their remaining debt is written off on return). Closed/cancelled loans are untouched.
 */
const recomputeLoanFromItems = (loan) => {
  const active = loan.items.filter((it) => (it.status || 'ACTIVE') !== 'REMOVED');
  loan.totalAmount = round2(active.reduce((s, it) => s + itemTotal(it), 0));
  loan.amountPaid = round2(active.reduce((s, it) => s + (Number(it.amountPaid) || 0), 0));
  loan.outstandingBalance = round2(active.reduce((s, it) => s + (Number(it.outstandingBalance) || 0), 0));
  if (loan.status === 'CANCELLED') return;
  if (loan.outstandingBalance <= 0.001) {
    loan.status = 'PAID';
    if (!loan.paidAt) loan.paidAt = new Date();
  } else {
    loan.paidAt = undefined;
    if (loan.amountPaid > 0) loan.status = 'PARTIALLY_PAID';
    else loan.status = 'ACTIVE';
  }
};

const NORM_EPS = 0.001;

/**
 * Repairs legacy loans whose items were stored without per-product financials
 * (totalAmount / amountPaid / outstandingBalance left at the schema default of 0) even though
 * the loan itself carries the real debt. Only runs when EVERY active item is missing its
 * figures; it rebuilds each item's totalAmount from quantity x unitPrice and spreads the loan's
 * recorded amountPaid proportionally across the items (the last item absorbs rounding) so the
 * per-item financials reconcile with the loan totals. Once repaired, per-product pay / edit /
 * remove and whole-loan recomputation all behave correctly. Returns true when anything changed.
 */
const normalizeLegacyItems = (loan) => {
  const items = loan.items || [];
  const active = (it) => {
    const s = it.status || 'ACTIVE';
    return s !== 'PAID' && s !== 'REMOVED' && s !== 'CANCELLED';
  };
  const activeItems = items.filter(active);
  if (activeItems.length === 0) return false;
  if (['PAID', 'CANCELLED'].includes(loan.status)) return false;
  const broken = (it) => Number(it.totalAmount) <= NORM_EPS || Number(it.outstandingBalance) <= NORM_EPS;
  if (!activeItems.every(broken)) return false;

  const weight = (it) => Math.max(0, Number(it.totalAmount) || (Number(it.quantity) * Number(it.unitPrice)) || 0);
  const total = round2(activeItems.reduce((s, it) => s + weight(it), 0));
  const loanPaid = round2(Math.max(0, Number(loan.amountPaid) || 0));
  let remaining = loanPaid;

  activeItems.forEach((it, idx) => {
    const isLast = idx === activeItems.length - 1;
    const t = round2(weight(it));
    const share = total > 0 ? Math.min(1, loanPaid / total) : 0;
    let paid = remaining > 0 ? round2(Math.min(remaining, isLast ? remaining : t * share)) : 0;
    paid = round2(Math.max(0, Math.min(paid, t)));
    it.totalAmount = t;
    it.amountPaid = paid;
    it.outstandingBalance = round2(Math.max(0, t - paid));
    it.status = computeItemStatus(t, paid);
    it.paidAt = it.status === 'PAID' ? (it.paidAt || new Date()) : undefined;
    it.updatedAt = new Date();
    remaining = round2(remaining - paid);
  });

  recomputeLoanFromItems(loan);
  return true;
};

/**
 * Applies a payment amount across the loan's active items (unpaid items first, in order).
 * Updates each touched item's amountPaid / outstandingBalance / status, then recomputes the loan
 * aggregates. Returns the amount actually applied.
 */
const applyPaymentToLoanItems = (loan, amount) => {
  normalizeLegacyItems(loan);
  let remaining = amount;
  for (const it of loan.items) {
    if (remaining <= 0.001) break;
    if ((it.status || 'ACTIVE') === 'REMOVED') continue;
    const due = Number(it.outstandingBalance) || 0;
    if (due <= 0.001) continue;
    const thisAmount = Math.min(remaining, due);
    it.amountPaid = round2((Number(it.amountPaid) || 0) + thisAmount);
    it.outstandingBalance = round2(Math.max(0, due - thisAmount));
    it.status = computeItemStatus(itemTotal(it), it.amountPaid);
    it.paidAt = it.status === 'PAID' ? new Date() : undefined;
    it.updatedAt = new Date();
    remaining = round2(remaining - thisAmount);
  }
  recomputeLoanFromItems(loan);
  return round2(amount - remaining);
};

const resolveCustomer = async ({ customerId, name, phone, session }) => {
  if (customerId) {
    const customer = await Customer.findById(customerId).session(session);
    if (!customer) throw new ApiError(404, 'Customer not found.');
    return customer;
  }
  if (!phone) throw new ApiError(400, 'Either an existing customer or a name and phone number is required.');
  let customer = await Customer.findOne({ phone: String(phone).trim() }).session(session);
  if (customer) {
    if (name && customer.name.toLowerCase() !== String(name).trim().toLowerCase()) {
      // keep existing customer record; do not duplicate accounts
    }
    return customer;
  }
  if (!name) throw new ApiError(400, 'Customer name is required for a new customer.');
  customer = await Customer.create(
    [{ name: name.trim(), phone: String(phone).trim(), status: 'ACTIVE' }],
    { session }
  );
  return customer[0];
};

/**
 * Creates a sale atomically:
 * validate -> create sale -> decrement stock (+transactions) -> payment(s) -> loan if credit -> notifications -> audit.
 *
 * Supports multiple products, an editable per-item selling price (unitPrice), optional per-item
 * cost override (costPrice) used by on-demand / order fulfilment, partial payment for any method,
 * and snapshots actual cost/profit values at the time of the transaction.
 */
const createSale = async ({ payload, user }) => {
  const settings = await Setting.getSettings();
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const {
        items,
        discount = 0,
        amountPaid = 0,
        paymentMethod,
        paymentReference,
        dueDate,
        notes,
        order,
        onDemand,
        itemPaid,
        saleType = 'NORMAL',
        deductStock = true,
        skipStockCheck = false,
        skipCustomerAggregates = false,
        skipPaymentRecord = false
      } = payload;

      if (!Array.isArray(items) || items.length === 0) {
        throw new ApiError(400, 'Sale must contain at least one product.');
      }

      const saleTypes = ['NORMAL', 'ORDER', 'ON_DEMAND'];
      if (!saleTypes.includes(saleType)) throw new ApiError(400, 'Invalid sale type.');

      const allowedMethods = ['CASH', 'MOMO', 'BANK', 'LOAN', 'CREDIT'];
      if (!allowedMethods.includes(paymentMethod)) {
        throw new ApiError(400, 'Payment method must be one of CASH, MOMO, BANK, LOAN, CREDIT.');
      }

      const customer = await resolveCustomer({
        customerId: payload.customer,
        name: payload.customerName,
        phone: payload.customerPhone,
        session
      });

      // Validate products & availability, build snapshots with actual transaction values.
      const saleItems = [];
      const combinedQuantityByProduct = new Map();
      for (const item of items) {
        const product = await Product.findById(item.product).session(session);
        if (!product) throw new ApiError(404, `Product not found: ${item.product}`);
        if (product.status !== 'ACTIVE') {
          throw new ApiError(400, `Product "${product.name}" is inactive.`);
        }
        const qty = Number(item.quantity);
        if (!qty || qty <= 0) throw new ApiError(400, `Invalid quantity for "${product.name}".`);
        const available = product.quantity;
        const productKey = String(product._id);
        const combinedQuantity = (combinedQuantityByProduct.get(productKey) || 0) + qty;
        combinedQuantityByProduct.set(productKey, combinedQuantity);
        const unitPrice = Number(item.unitPrice ?? product.sellingPrice);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new ApiError(400, `Invalid price for "${product.name}".`);
        const costPriceAtSale = Number.isFinite(Number(item.costPrice)) && Number(item.costPrice) >= 0
          ? Number(item.costPrice)
          : Number(product.buyingPrice) || 0;
        const itemDiscount = Math.max(0, Number(item.discount || 0));
        const totalRevenue = qty * unitPrice - itemDiscount;
        const totalCost = costPriceAtSale * qty;
        saleItems.push({
          product: product._id,
          productName: product.name,
          sku: product.sku,
          quantity: qty,
          unitPrice,
          discount: itemDiscount,
          subtotal: totalRevenue,
          costPriceAtSale,
          sellingPriceAtSale: unitPrice,
          totalCost,
          totalRevenue,
          profit: totalRevenue - totalCost
        });
      }

      if (!skipStockCheck) {
        for (const [productId, combinedQuantity] of combinedQuantityByProduct.entries()) {
          const product = await Product.findById(productId).session(session);
          if (product && combinedQuantity > product.quantity && !settings.allowBackorders && user.role.name !== 'Super Admin') {
            throw new ApiError(400, `Not enough stock for "${product.name}". Available: ${product.quantity}, requested: ${combinedQuantity}.`);
          }
        }
      }

      const subtotal = saleItems.reduce((s, i) => s + i.subtotal, 0);
      const totalDiscount = Math.max(0, Number(discount));
      if (totalDiscount > subtotal) throw new ApiError(400, 'Discount cannot exceed the subtotal.');
      const total = subtotal - totalDiscount;
      const totalCost = saleItems.reduce((s, i) => s + i.totalCost, 0);
      const totalProfit = total - totalCost;

      // Determine paid amount. Any method may be paid partially; a balance creates a credit record.
      const explicit = Number(amountPaid);
      let paidAmount;
      if (paymentMethod === 'LOAN' || paymentMethod === 'CREDIT') {
        paidAmount = Math.max(0, Number.isFinite(explicit) ? explicit : 0);
      } else {
        paidAmount = Number.isFinite(explicit) && explicit > 0 ? Math.min(explicit, total) : total;
      }
      if (!Number.isFinite(paidAmount) || paidAmount < 0) throw new ApiError(400, 'Invalid payment amount.');
      if (paidAmount > total) {
        throw new ApiError(400, 'Paid amount cannot exceed the sale total.');
      }

      const balance = Math.max(0, total - paidAmount);
      const saleNumber = await nextSequence('saleNumber', 'INV', session);

      // A balance implies credit terms regardless of the selected payment method.
      const effectivePaymentMethod = balance > 0 ? (paymentMethod === 'LOAN' ? 'LOAN' : 'MIXED') : paymentMethod;

      const [sale] = await Sale.create(
        [
          {
            saleNumber,
            customer: customer._id,
            customerName: customer.name,
            items: saleItems,
            subtotal,
            discount: totalDiscount,
            total,
            totalCost,
            totalProfit,
            amountPaid: paidAmount,
            balance,
            paymentMethod: effectivePaymentMethod,
            paymentStatus: computeStatus(total, paidAmount),
            saleType,
            paymentReference,
            cashier: user._id,
            notes,
            order,
            onDemand
          }
        ],
        { session }
      );

      // Stock movements (skipped for on-demand sales where goods never enter own stock)
      if (deductStock) {
        for (const [productId, combinedQuantity] of combinedQuantityByProduct.entries()) {
          const item = saleItems.find((candidate) => String(candidate.product) === productId);
          await applyStockMovement({
            productId,
            type: 'SALE',
            quantity: combinedQuantity,
            reason: `Sold on ${sale.saleNumber}`,
            reference: sale.saleNumber,
            unitPrice: item?.unitPrice || 0,
            sale: sale._id,
            user,
            session
          });
        }
      }

      // Payment records
      if (paidAmount > 0 && !skipPaymentRecord) {
        const paymentNumber = await nextSequence('paymentNumber', 'PAY', session);
        await Payment.create(
          [
            {
              paymentNumber,
              amount: paidAmount,
              method: (paymentMethod === 'LOAN' || paymentMethod === 'CREDIT') ? 'CASH' : paymentMethod,
              reference: paymentReference,
              type: 'SALE_PAYMENT',
              sale: sale._id,
              customer: customer._id,
              customerName: customer.name,
              receivedBy: user._id,
              paymentDate: sale.createdAt || new Date(),
              notes: (paymentMethod === 'LOAN' || paymentMethod === 'CREDIT') ? 'Down payment on credit sale' : undefined
            }
          ],
          { session }
        );
      }

      // Loan / credit record when unpaid balance remains
      if (balance > 0) {
        const loanNumber = await nextSequence('loanNumber', 'LN', session);
        const finalDueDate = dueDate ? new Date(dueDate) : new Date(Date.now() + (settings.defaultDueDays || 30) * 86400000);
        // Any down payment is allocated across the loan products so the loan's per-product
        // financials (amountPaid / outstandingBalance) add up to the loan totals from day one.
        // The caller may pass explicit per-item amounts (itemPaid[]) instead so a specific
        // product can be marked fully/partially paid at checkout while the others stay unpaid.
        let loanItems;
        const hasExplicitAllocation = itemPaid !== undefined && itemPaid !== null;
        if (hasExplicitAllocation && (!Array.isArray(itemPaid) || itemPaid.length !== saleItems.length)) {
          throw new ApiError(400, 'Per-item "paid now" amounts must match the number of cart products.');
        }
        if (hasExplicitAllocation) {
          const paidPerItem = itemPaid.map((v) => round2(Math.max(0, Number(v) || 0)));
          const paidSum = round2(paidPerItem.reduce((s, v) => s + v, 0));
          if (Math.abs(paidSum - paidAmount) > 0.01) {
            throw new ApiError(400, 'Per-item "paid now" amounts must add up to the total amount paid for the sale.');
          }
          loanItems = saleItems.map((i, idx) => {
            const itemTotal = round2(i.quantity * i.unitPrice);
            if (paidPerItem[idx] > itemTotal + 0.001) {
              throw new ApiError(400, `"Paid now" for "${i.productName}" cannot exceed its total of ${itemTotal.toLocaleString()} RWF.`);
            }
            const paid = round2(Math.min(paidPerItem[idx], itemTotal));
            return {
              product: i.product,
              productName: i.productName,
              productSku: i.sku,
              saleItemIndex: idx,
              quantity: i.quantity,
              unitPrice: i.unitPrice,
              totalAmount: itemTotal,
              amountPaid: paid,
              outstandingBalance: round2(Math.max(0, itemTotal - paid)),
              borrowedAt: sale.createdAt || new Date(),
              paidAt: paid >= itemTotal - 0.001 ? (sale.createdAt || new Date()) : undefined,
              status: computeItemStatus(itemTotal, paid)
            };
          });
        } else {
          let remainingDown = paidAmount;
          loanItems = saleItems.map((i, idx) => {
            const itemTotal = round2(i.quantity * i.unitPrice);
            const isLast = idx === saleItems.length - 1;
            let itemPaid = 0;
            if (remainingDown > 0) {
              const share = total > 0 ? Math.min(1, paidAmount / total) : 0;
              itemPaid = isLast
                ? remainingDown
                : round2(Math.min(remainingDown, itemTotal * share));
              itemPaid = round2(Math.max(0, Math.min(itemPaid, itemTotal)));
              remainingDown = round2(remainingDown - itemPaid);
            }
            const itemOutstanding = round2(Math.max(0, itemTotal - itemPaid));
            return {
              product: i.product,
              productName: i.productName,
              productSku: i.sku,
              saleItemIndex: idx,
              quantity: i.quantity,
              unitPrice: i.unitPrice,
              totalAmount: itemTotal,
              amountPaid: itemPaid,
              outstandingBalance: itemOutstanding,
              borrowedAt: sale.createdAt || new Date(),
              paidAt: itemPaid >= itemTotal - 0.001 ? (sale.createdAt || new Date()) : undefined,
              status: computeItemStatus(itemTotal, itemPaid)
            };
          });
        }
        await Loan.create(
          [
            {
              loanNumber,
              customer: customer._id,
              customerName: customer.name,
              customerPhone: customer.phone,
              sale: sale._id,
              saleNumber: sale.saleNumber,
              items: loanItems,
              totalAmount: total,
              amountPaid: paidAmount,
              outstandingBalance: balance,
              dueDate: finalDueDate,
              status: paidAmount > 0 ? 'PARTIALLY_PAID' : 'ACTIVE',
              createdBy: user._id
            }
          ],
          { session }
        );

        await notify({
          type: 'LOAN_CREATED',
          title: 'New Credit Sale',
          message: `${customer.name} owes ${balance.toLocaleString()} RWF on ${sale.saleNumber} (${loanNumber}). Due ${finalDueDate.toISOString().slice(0, 10)}.`,
          link: '/loans',
          meta: { saleId: sale._id },
          session
        });
      }

      // Customer aggregates
      if (!skipCustomerAggregates) {
        customer.totalPurchases += total;
        customer.totalPaid += paidAmount;
        customer.outstandingBalance += balance;
        await customer.save({ session });
      }

      await notify({
        type: 'NEW_SALE',
        title: 'New Sale',
        message: `${sale.saleNumber}: ${customer.name} purchased ${saleItems.length} product(s) for ${total.toLocaleString()} RWF.`,
        link: `/sales/${sale._id}`,
        meta: { saleId: sale._id },
        session
      });

      await logAction({
        user,
        action: ACTIONS.SALE_CREATE,
        entity: 'Sale',
        entityId: sale._id,
        description: `Created sale ${sale.saleNumber} for ${customer.name}, total ${total} RWF, paid ${paidAmount} RWF, cost ${totalCost} RWF, profit ${totalProfit} RWF.`,
        details: { items: saleItems, total, totalCost, totalProfit, paidAmount, balance, paymentMethod, saleType },
        session
      });

      result = sale;
    });
    return result;
  } finally {
    session.endSession();
  }
};

/** Cancels a sale: restores stock, cancels linked loans, reverses customer aggregates. */
const cancelSale = async ({ saleId, reason, user }) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const sale = await Sale.findById(saleId).session(session);
      if (!sale) throw new ApiError(404, 'Sale not found.');
      if (sale.status === 'CANCELLED') throw new ApiError(400, 'Sale is already cancelled.');

      // On-demand sales never touch our own stock, so do not restore anything.
      if (sale.saleType !== 'ON_DEMAND') {
        for (const item of sale.items) {
          await applyStockMovement({
            productId: item.product,
            type: 'SALE_CANCEL',
            quantity: item.quantity,
            reason: `Sale ${sale.saleNumber} cancelled: ${reason}`,
            reference: sale.saleNumber,
            user,
            session
          });
        }
      }

      // If this was an on-demand sale, cancel the linked on-demand transaction too.
      if (sale.saleType === 'ON_DEMAND' && sale.onDemand) {
        const OnDemand = require('../models/OnDemand');
        const onDemand = await OnDemand.findById(sale.onDemand).session(session);
        if (onDemand && onDemand.status !== 'CANCELLED') {
          onDemand.status = 'CANCELLED';
          onDemand.notes = `${onDemand.notes ? onDemand.notes + '; ' : ''}Linked sale ${sale.saleNumber} cancelled: ${reason}`;
          await onDemand.save({ session });
        }
      }

      const loans = await Loan.find({ sale: sale._id, status: { $nin: ['CANCELLED', 'PAID'] } }).session(session);
      for (const loan of loans) {
        loan.status = 'CANCELLED';
        loan.cancelReason = `Linked sale ${sale.saleNumber} cancelled`;
        await loan.save({ session });
      }

      const customer = await Customer.findById(sale.customer).session(session);
      if (customer) {
        customer.totalPurchases = Math.max(0, customer.totalPurchases - sale.total);
        customer.totalPaid = Math.max(0, customer.totalPaid - sale.amountPaid);
        const loanBalance = loans.reduce((s, l) => s + l.outstandingBalance, 0);
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance - loanBalance);
        await customer.save({ session });
      }

      sale.status = 'CANCELLED';
      sale.cancelledReason = reason;
      await sale.save({ session });

      await logAction({
        user,
        action: ACTIONS.SALE_CANCEL,
        entity: 'Sale',
        entityId: sale._id,
        description: `Cancelled sale ${sale.saleNumber}. Reason: ${reason}`,
        details: { reason },
        session
      });

      result = sale;
    });
    return result;
  } finally {
    session.endSession();
  }
};

/** Adds a repayment to a loan (and updates the linked sale + customer). */
const repayLoan = async ({ loanId, amount, method, reference, notes, paymentDate, user }) => {
  const paidOn = paymentDate ? new Date(paymentDate) : new Date();
  if (Number.isNaN(paidOn.getTime())) throw new ApiError(400, 'Invalid payment date.');
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const loan = await Loan.findById(loanId).session(session);
      if (!loan) throw new ApiError(404, 'Loan not found.');
      if (['PAID', 'CANCELLED'].includes(loan.status)) {
        throw new ApiError(400, `This loan is already ${loan.status.toLowerCase()}.`);
      }
      const payAmount = Number(amount);
      if (!payAmount || payAmount <= 0) throw new ApiError(400, 'Payment amount must be greater than zero.');
      if (payAmount > loan.outstandingBalance + 0.001) {
        throw new ApiError(400, `Payment exceeds the outstanding balance of ${loan.outstandingBalance.toLocaleString()} RWF.`);
      }

      const previousBalance = loan.outstandingBalance;
      const newBalance = Math.max(0, previousBalance - payAmount);

      const paymentNumber = await nextSequence('paymentNumber', 'PAY', session);
      const payment = await Payment.create(
        [
          {
            paymentNumber,
            amount: payAmount,
            method,
            reference,
            type: 'LOAN_REPAYMENT',
            sale: loan.sale,
            loan: loan._id,
            customer: loan.customer,
            customerName: loan.customerName,
            receivedBy: user._id,
            paymentDate: paidOn,
            notes
          }
        ],
        { session }
      );

      applyPaymentToLoanItems(loan, payAmount);
      await loan.save({ session });

      const sale = await Sale.findById(loan.sale).session(session);
      if (sale && sale.status === 'COMPLETED') {
        sale.amountPaid += payAmount;
        sale.balance = Math.max(0, sale.balance - payAmount);
        sale.paymentStatus = computeStatus(sale.total, sale.amountPaid);
        await sale.save({ session });
      }

      // If this loan settled an order that has not yet been converted, update the order too.
      if (loan.order) {
        const Order = require('../models/Order');
        const order = await Order.findById(loan.order).session(session);
        if (order) {
          order.amountPaid += payAmount;
          order.balance = Math.max(0, order.balance - payAmount);
          if (order.balance <= 0.001 && order.status !== 'COMPLETED' && order.status !== 'CANCELLED' && !order.sale) {
            // Fully repaid through the loan: convert the order into a sale now (no duplicate payments).
            const { finalizeOrder } = require('./orderService');
            await finalizeOrder({ order, session, user, customerAccountingDone: true });
          } else {
            if (order.status === 'PENDING' || order.status === 'CONFIRMED') {
              order.status = 'PARTIALLY_PAID';
            }
            await order.save({ session });
          }
        }
      }

      const customer = await Customer.findById(loan.customer).session(session);
      if (customer) {
        customer.totalPaid += payAmount;
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance - payAmount);
        await customer.save({ session });
      }

      await notify({
        type: 'LOAN_REPAYMENT',
        title: 'Loan Repayment Received',
        message: `${loan.customerName} repaid ${payAmount.toLocaleString()} RWF on ${loan.loanNumber}. Remaining: ${newBalance.toLocaleString()} RWF.`,
        link: `/loans/${loan._id}`,
        meta: { loanId: loan._id },
        session
      });

      await logAction({
        user,
        action: ACTIONS.LOAN_REPAYMENT,
        entity: 'Loan',
        entityId: loan._id,
        description: `Repayment ${paymentNumber}: ${payAmount} RWF from ${loan.customerName} on ${loan.loanNumber}. Balance ${previousBalance} -> ${newBalance}.`,
        details: { paymentNumber, amount: payAmount, method, previousBalance, newBalance },
        session
      });

      result = { loan, payment };
    });
    return result;
  } finally {
    session.endSession();
  }
};

/**
 * Applies a single payment across ALL of a customer's open loans (oldest first) inside one
 * transaction. The payment amount is distributed loan-by-loan until it is exhausted, so an
 * entered amount automatically clears the full total debt when it is large enough.
 */
const repayCustomerLoans = async ({ customerId, amount, method, reference, notes, paymentDate, user }) => {
  const payAmount = Number(amount);
  if (!payAmount || payAmount <= 0) throw new ApiError(400, 'Payment amount must be greater than zero.');
  if (!['CASH', 'MOMO', 'BANK'].includes(method)) throw new ApiError(400, 'Payment method must be CASH, MOMO or BANK.');
  const paidOn = paymentDate ? new Date(paymentDate) : new Date();
  if (Number.isNaN(paidOn.getTime())) throw new ApiError(400, 'Invalid payment date.');

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const customer = await Customer.findById(customerId).session(session);
      if (!customer) throw new ApiError(404, 'Customer not found.');

      const loans = await Loan.find({
        customer: customerId,
        status: { $in: ['ACTIVE', 'PARTIALLY_PAID', 'OVERDUE'] }
      }).sort({ createdAt: 1 }).session(session);

      let remaining = payAmount;
      let applied = 0;
      const payments = [];
      const touchedLoans = [];

      for (const loan of loans) {
        if (remaining <= 0.001) break;
        const due = Number(loan.outstandingBalance);
        if (due <= 0.001) continue;

        const thisAmount = Math.min(remaining, due);
        const previousBalance = due;
        const newBalance = Math.max(0, due - thisAmount);

        const paymentNumber = await nextSequence('paymentNumber', 'PAY', session);
        const [payment] = await Payment.create(
          [
            {
              paymentNumber,
              amount: thisAmount,
              method,
              reference,
              type: 'LOAN_REPAYMENT',
              sale: loan.sale,
              loan: loan._id,
              customer: customer._id,
              customerName: customer.name,
              receivedBy: user._id,
              paymentDate: paidOn,
              notes
            }
          ],
          { session }
        );

        applyPaymentToLoanItems(loan, thisAmount);
        await loan.save({ session });

        const sale = await Sale.findById(loan.sale).session(session);
        if (sale && sale.status === 'COMPLETED') {
          sale.amountPaid += thisAmount;
          sale.balance = Math.max(0, sale.balance - thisAmount);
          sale.paymentStatus = computeStatus(sale.total, sale.amountPaid);
          await sale.save({ session });
        }

        if (loan.order) {
          const Order = require('../models/Order');
          const order = await Order.findById(loan.order).session(session);
          if (order) {
            order.amountPaid += thisAmount;
            order.balance = Math.max(0, order.balance - thisAmount);
            if (order.balance <= 0.001 && order.status !== 'COMPLETED' && order.status !== 'CANCELLED' && !order.sale) {
              const { finalizeOrder } = require('./orderService');
              await finalizeOrder({ order, session, user, customerAccountingDone: true });
            } else if (order.status === 'PENDING' || order.status === 'CONFIRMED') {
              order.status = 'PARTIALLY_PAID';
              await order.save({ session });
            } else if (order.balance <= 0.001) {
              order.status = 'PAID';
              await order.save({ session });
            }
          }
        }

        await notify({
          type: 'LOAN_REPAYMENT',
          title: 'Loan Repayment Received',
          message: `${customer.name} repaid ${thisAmount.toLocaleString()} RWF on ${loan.loanNumber}. Remaining: ${newBalance.toLocaleString()} RWF.`,
          link: `/loans/${loan._id}`,
          meta: { loanId: loan._id },
          session
        });

        await logAction({
          user,
          action: ACTIONS.LOAN_REPAYMENT,
          entity: 'Loan',
          entityId: loan._id,
          description: `Repayment ${paymentNumber}: ${thisAmount} RWF from ${customer.name} on ${loan.loanNumber}. Balance ${previousBalance} -> ${newBalance}.`,
          details: { paymentNumber, amount: thisAmount, method, previousBalance, newBalance },
          session
        });

        applied += thisAmount;
        remaining -= thisAmount;
        payments.push(payment);
        touchedLoans.push(loan);
      }

      if (applied <= 0) throw new ApiError(400, 'This customer has no outstanding loan balance to repay.');

      customer.totalPaid += applied;
      customer.outstandingBalance = Math.max(0, customer.outstandingBalance - applied);
      await customer.save({ session });

      result = {
        appliedAmount: applied,
        payments,
        loans: touchedLoans,
        customerOutstanding: customer.outstandingBalance
      };
    });
    return result;
  } finally {
    session.endSession();
  }
};

/** Records a repayment against ONE specific loan item (product) only.
 *  All other products in the loan stay untouched. Payment history is preserved.
 *  The optional idempotencyKey makes repeated submissions (double-clicks,
 *  network retries) return the already-recorded payment instead of charging twice. */
const repayLoanItem = async ({
  loanId,
  loanItemIndex,
  amount,
  method,
  reference,
  notes,
  paymentDate,
  idempotencyKey,
  user
}) => {
  const payAmount = Number(amount);
  if (!payAmount || payAmount <= 0) throw new ApiError(400, 'Payment amount must be greater than zero.');
  if (!['CASH', 'MOMO', 'BANK'].includes(method)) throw new ApiError(400, 'Payment method must be CASH, MOMO or BANK.');
  const paidOn = paymentDate ? new Date(paymentDate) : new Date();
  if (Number.isNaN(paidOn.getTime())) throw new ApiError(400, 'Invalid payment date.');
  const cleanKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 120) : undefined;

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      // A retried request must not apply a second payment even if the loan is now paid.
      if (cleanKey) {
        const existing = await Payment.findOne({ idempotencyKey: cleanKey }).session(session);
        if (existing) {
          const existingLoan = existing.loan
            ? await Loan.findById(existing.loan).session(session)
            : null;
          result = { loan: existingLoan, payment: existing, duplicate: true };
          return;
        }
      }

      const loan = await Loan.findById(loanId).session(session);
      if (!loan) throw new ApiError(404, 'Loan not found.');
      if (['PAID', 'CANCELLED'].includes(loan.status)) {
        throw new ApiError(400, `This loan is already ${loan.status.toLowerCase()}.`);
      }
      ensureItemMetadata(loan);
      const idx = Number(loanItemIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= (loan.items || []).length) {
        throw new ApiError(400, 'Invalid loan item index.');
      }
      const item = loan.items[idx];
      if ((item.status || 'UNPAID') === 'REMOVED') {
        throw new ApiError(400, `"${item.productName}" was returned/removed and cannot receive payments.`);
      }
      normalizeLegacyItems(loan);
      const due = Number(item.outstandingBalance) || 0;
      if (due <= 0.001) throw new ApiError(400, `"${item.productName}" is already fully paid.`);
      if (payAmount > due + 0.001) {
        throw new ApiError(400, `Payment exceeds the remaining balance of ${due.toLocaleString()} RWF for "${item.productName}".`);
      }

      const previousBalance = Number(loan.outstandingBalance) || 0;
      const paymentNumber = await nextSequence('paymentNumber', 'PAY', session);
      const payment = await Payment.create(
        [
          {
            paymentNumber,
            amount: payAmount,
            method,
            reference,
            notes,
            paymentDate: paidOn,
            idempotencyKey: cleanKey,
            type: 'LOAN_REPAYMENT',
            sale: loan.sale,
            loan: loan._id,
            loanItemIndex: idx,
            loanItemName: item.productName,
            customer: loan.customer,
            customerName: loan.customerName,
            receivedBy: user._id
          }
        ],
        { session }
      );

      item.amountPaid = round2((Number(item.amountPaid) || 0) + payAmount);
      item.outstandingBalance = round2(Math.max(0, due - payAmount));
      item.status = computeItemStatus(itemTotal(item), item.amountPaid);
      item.paidAt = item.status === 'PAID' ? paidOn : undefined;
      item.updatedAt = new Date();
      recomputeLoanFromItems(loan);
      await loan.save({ session });

      const newBalance = Number(loan.outstandingBalance) || 0;

      const sale = await Sale.findById(loan.sale).session(session);
      if (sale && sale.status === 'COMPLETED') {
        sale.amountPaid += payAmount;
        sale.balance = Math.max(0, sale.balance - payAmount);
        sale.paymentStatus = computeStatus(sale.total, sale.amountPaid);
        await sale.save({ session });
      }

      if (loan.order) {
        const Order = require('../models/Order');
        const order = await Order.findById(loan.order).session(session);
        if (order) {
          order.amountPaid += payAmount;
          order.balance = Math.max(0, order.balance - payAmount);
          if (order.balance <= 0.001 && order.status !== 'COMPLETED' && order.status !== 'CANCELLED' && !order.sale) {
            const { finalizeOrder } = require('./orderService');
            await finalizeOrder({ order, session, user, customerAccountingDone: true });
          } else if (order.status === 'PENDING' || order.status === 'CONFIRMED') {
            order.status = 'PARTIALLY_PAID';
            await order.save({ session });
          } else if (order.balance <= 0.001) {
            order.status = 'PAID';
            await order.save({ session });
          }
        }
      }

      const customer = await Customer.findById(loan.customer).session(session);
      let customerOutstanding = null;
      if (customer) {
        customer.totalPaid += payAmount;
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance - payAmount);
        await customer.save({ session });
        customerOutstanding = customer.outstandingBalance;
      }

      await notify({
        type: 'LOAN_REPAYMENT',
        title: 'Loan Repayment Received',
        message: `${loan.customerName} repaid ${payAmount.toLocaleString()} RWF for ${item.productName} on ${loan.loanNumber}. Item remaining: ${item.outstandingBalance.toLocaleString()} RWF.`,
        link: `/loans/${loan._id}`,
        meta: { loanId: loan._id },
        session
      });

      await logAction({
        user,
        action: ACTIONS.LOAN_REPAYMENT,
        entity: 'Loan',
        entityId: loan._id,
        description: `Repayment ${paymentNumber}: ${payAmount} RWF from ${loan.customerName} for "${item.productName}" on ${loan.loanNumber}. Item balance ${due} -> ${item.outstandingBalance}.`,
        details: { paymentNumber, amount: payAmount, method, paymentDate: paidOn, loanItemIndex: idx, loanItemName: item.productName, previousBalance, newBalance },
        session
      });

      result = {
        loan,
        payment,
        customerOutstanding,
        item: { index: idx, name: item.productName, status: item.status, outstandingBalance: item.outstandingBalance }
      };
    });
    return result;
  } finally {
    session.endSession();
  }
};

/** Marks a single loan item as returned/removed without touching any other product in the loan.
 *  The item's remaining debt is written off and the loan aggregates are recalculated. */
const removeLoanItem = async ({ loanId, loanItemIndex, reason, user }) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const loan = await Loan.findById(loanId).session(session);
      if (!loan) throw new ApiError(404, 'Loan not found.');
      if (['PAID', 'CANCELLED'].includes(loan.status)) {
        throw new ApiError(400, `This loan is already ${loan.status.toLowerCase()} and cannot be modified.`);
      }
      const idx = Number(loanItemIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= (loan.items || []).length) {
        throw new ApiError(400, 'Invalid loan item index.');
      }
      const item = loan.items[idx];
      if ((item.status || 'ACTIVE') === 'REMOVED') throw new ApiError(400, `"${item.productName}" is already returned/removed.`);

      normalizeLegacyItems(loan);

      const writeOff = Number(item.outstandingBalance) || 0;
      const paidBack = Number(item.amountPaid) || 0;
      const previousBalance = Number(loan.outstandingBalance) || 0;

      item.status = 'REMOVED';
      item.outstandingBalance = 0;
      item.removedAt = new Date();
      item.removeReason = (reason || 'Product returned').trim();
      item.updatedAt = new Date();
      recomputeLoanFromItems(loan);
      await loan.save({ session });

      const customer = await Customer.findById(loan.customer).session(session);
      if (customer) {
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance - writeOff);
        // Money paid toward the returned item is credited back so the customer's
        // totals stay consistent with the loan. Payment history is fully preserved.
        if (paidBack > 0) customer.totalPaid = Math.max(0, customer.totalPaid - paidBack);
        await customer.save({ session });
      }

      await logAction({
        user,
        action: ACTIONS.LOAN_ITEM_REMOVE,
        entity: 'Loan',
        entityId: loan._id,
        description: `Returned/removed "${item.productName}" from ${loan.loanNumber} (${item.quantity} x ${item.unitPrice} RWF). Debt written off: ${writeOff.toLocaleString()} RWF, repaid credited back: ${paidBack.toLocaleString()} RWF. Reason: ${item.removeReason}`,
        details: { loanItemIndex: idx, loanItemName: item.productName, writeOff, paidBack, previousBalance, newBalance: Number(loan.outstandingBalance), reason: item.removeReason },
        session
      });

      await notify({
        type: 'LOAN_REPAIR',
        title: 'Loan Product Returned',
        message: `${item.productName} returned by ${loan.customerName}. Remaining loan debt: ${loan.outstandingBalance.toLocaleString()} RWF.`,
        link: `/loans/${loan._id}`,
        meta: { loanId: loan._id },
        session
      });

      result = { loan, removedItem: item };
    });
    return result;
  } finally {
    session.endSession();
  }
};

/** Edits a single loan item (product / quantity / price / amount) without touching other items.
 *  Paid history is preserved; loan totals and the customer's outstanding balance are recalculated. */
const updateLoanItem = async ({ loanId, loanItemIndex, updates, user }) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const loan = await Loan.findById(loanId).session(session);
      if (!loan) throw new ApiError(404, 'Loan not found.');
      if (['PAID', 'CANCELLED'].includes(loan.status)) {
        throw new ApiError(400, `Closed loans (${loan.status.toLowerCase()}) cannot be edited.`);
      }
      const idx = Number(loanItemIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= (loan.items || []).length) {
        throw new ApiError(400, 'Invalid loan item index.');
      }
      const item = loan.items[idx];
      if ((item.status || 'ACTIVE') === 'REMOVED') {
        throw new ApiError(400, `"${item.productName}" was returned/removed and cannot be edited.`);
      }

      let productName = item.productName;
      const productId = updates.product || item.product;
      if (productId && String(productId) !== String(item.product)) {
        const product = await Product.findById(productId).session(session);
        if (!product) throw new ApiError(404, 'Product not found.');
        productName = product.name;
      }
      const quantity = Number(updates.quantity ?? item.quantity);
      const unitPrice = Number(updates.unitPrice ?? item.unitPrice);
      if (!quantity || quantity <= 0) throw new ApiError(400, 'Invalid quantity.');
      if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new ApiError(400, 'Invalid price.');

      normalizeLegacyItems(loan);
      const paidSoFar = Number(item.amountPaid) || 0;
      const newTotal = round2(quantity * unitPrice);

      const oldLoanOutstanding = Number(loan.outstandingBalance) || 0;

      item.product = productId || undefined;
      item.productName = productName;
      item.quantity = quantity;
      item.unitPrice = unitPrice;
      item.totalAmount = newTotal;
      item.amountPaid = Math.min(paidSoFar, newTotal);
      item.outstandingBalance = round2(Math.max(0, newTotal - item.amountPaid));
      item.status = computeItemStatus(newTotal, item.amountPaid);
      item.updatedAt = new Date();
      recomputeLoanFromItems(loan);
      await loan.save({ session });

      const customer = await Customer.findById(loan.customer).session(session);
      if (customer) {
        const delta = (Number(loan.outstandingBalance) || 0) - oldLoanOutstanding;
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance + delta);
        await customer.save({ session });
      }

      await logAction({
        user,
        action: ACTIONS.LOAN_ITEM_UPDATE,
        entity: 'Loan',
        entityId: loan._id,
        description: `Updated "${item.productName}" on ${loan.loanNumber}: ${item.quantity} x ${item.unitPrice} RWF = ${item.totalAmount} RWF (paid ${item.amountPaid}, remaining ${item.outstandingBalance}).`,
        details: { loanItemIndex: idx, item, totalAmount: loan.totalAmount, outstandingBalance: loan.outstandingBalance },
        session
      });

      result = { loan };
    });
    return result;
  } finally {
    session.endSession();
  }
};

/** Fully removes a sale document (no soft-delete) inside the caller's transaction.
 *  - Restores stock unless the sale is cancelled or an on-demand sale.
 *  - Deletes the sale's payments, linked loans and their repayments.
 *  - Does NOT touch customer aggregates (the caller owns those) so it can be reused
 *    by the order delete cascade without double-reversing totals. */
const removeSaleRecord = async ({ sale, session, user }) => {
  const loans = await Loan.find({ sale: sale._id }).session(session);
  const loanIds = loans.map((l) => l._id);
  const payments = await Payment.find({
    $or: [{ sale: sale._id }, { loan: { $in: loanIds } }]
  }).session(session);

  if (sale.status !== 'CANCELLED' && sale.saleType !== 'ON_DEMAND') {
    for (const item of sale.items) {
      await applyStockMovement({
        productId: item.product,
        type: 'SALE_CANCEL',
        quantity: item.quantity,
        reason: `Sale ${sale.saleNumber} deleted: stock restored`,
        reference: sale.saleNumber,
        user,
        session
      });
    }
  }

  for (const p of payments) await p.deleteOne({ session });
  for (const l of loans) await l.deleteOne({ session });
  await sale.deleteOne({ session });

  return { payments, loans };
};

/** Permanently deletes a sale and reverses every effect it caused.
 *  - Restores stock (unless cancelled / on-demand).
 *  - Deletes the sale's own payments and linked loans (+ repayments).
 *  - Reverses customer totals (totalPurchases / totalPaid / outstanding).
 *  Guard rails: sales that belong to an on-demand transaction or were converted from
 *  an order must be deleted through their parent record so no accounting is corrupted. */
const deleteSale = async ({ saleId, user }) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const sale = await Sale.findById(saleId).session(session);
      if (!sale) throw new ApiError(404, 'Sale not found.');

      if (sale.saleType === 'ON_DEMAND' && sale.onDemand) {
        throw new ApiError(400, 'This sale belongs to an On-Demand transaction. Delete the On-Demand record instead (it includes the sale).');
      }
      if (sale.saleType === 'ORDER' && sale.order) {
        throw new ApiError(400, 'This sale was converted from an order. Delete the order instead (it removes this sale too).');
      }

      const { payments } = await removeSaleRecord({ sale, session, user });

      const customer = await Customer.findById(sale.customer).session(session);
      if (customer && sale.status !== 'CANCELLED') {
        const paidToReverse = payments.reduce((s, p) => s + p.amount, 0);
        customer.totalPurchases = Math.max(0, customer.totalPurchases - sale.total);
        customer.totalPaid = Math.max(0, customer.totalPaid - paidToReverse);
        customer.outstandingBalance = Math.max(0, customer.outstandingBalance - sale.balance);
        await customer.save({ session });
      }

      await logAction({
        user,
        action: ACTIONS.SALE_DELETE,
        entity: 'Sale',
        entityId: sale._id,
        description: `Deleted sale ${sale.saleNumber} permanently (${sale.total} RWF, paid ${sale.amountPaid} RWF, profit ${sale.totalProfit} RWF). Stock, payments and loans reversed.`
      });

      result = sale;
    });
    return result;
  } finally {
    session.endSession();
  }
};

module.exports = {
  createSale,
  cancelSale,
  repayLoan,
  repayCustomerLoans,
  repayLoanItem,
  removeLoanItem,
  updateLoanItem,
  deleteSale,
  removeSaleRecord,
  round2,
  computeItemStatus,
  normalizeItemStatus,
  ensureItemMetadata,
  normalizeLegacyItems,
  recomputeLoanFromItems
};
