/**
 * Safe, idempotent migration for the customer-grouped Loans module.
 *
 * What it does:
 *   1. Backfills per-item financial fields (totalAmount / amountPaid /
 *      outstandingBalance / status) on legacy loans so every product can be
 *      independently managed and paid. The loan-level totals are preserved.
 *   2. Backfills product traceability metadata on every loan item:
 *        product, productSku, saleItemIndex, borrowedAt, paidAt.
 *   3. Normalizes legacy item status ACTIVE -> UNPAID (PAID / PARTIALLY_PAID /
 *      REMOVED are preserved).
 *   4. Backfills Payment.paymentDate from createdAt for historical payments.
 *   5. Assigns a loanItemIndex to legacy payments ONLY when the loan has a
 *      single active product (unambiguous). Multi-product loans keep their
 *      payments unallocated so they can be reconciled manually instead of
 *      having money guessed onto the wrong product.
 *
 * Existing loans, sales, customers and payment history are never deleted.
 * Safe to run multiple times.
 *
 * Usage:  node scripts/migrate-loan-items.js
 */
require('../config/env');

const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const { stopLocalMongo } = require('../config/localMongo');
const Loan = require('../models/Loan');
const Product = require('../models/Product');
const Payment = require('../models/Payment');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const ITEM_STATUSES = ['UNPAID', 'ACTIVE', 'PARTIALLY_PAID', 'PAID', 'REMOVED'];

const computeItemStatus = (total, paid) => {
  if ((Number(paid) || 0) <= 0) return 'UNPAID';
  if ((Number(paid) || 0) >= (Number(total) || 0) - 0.001) return 'PAID';
  return 'PARTIALLY_PAID';
};

/** True when every active item already has believable financial figures. */
const financialsReady = (loan) => {
  if (!Array.isArray(loan.items) || loan.items.length === 0) return false;
  return loan.items.every(
    (item) =>
      Number(item.totalAmount) > 0.001 &&
      ITEM_STATUSES.includes(item.status || 'UNPAID')
  );
};

const distributeLegacyFinancials = (loan) => {
  const items = loan.items || [];
  const loanPaid = round2(Math.max(0, Number(loan.amountPaid) || 0));
  const values = items.map((item) => ({
    item,
    total: Number(item.totalAmount) > 0
      ? Number(item.totalAmount)
      : round2((Number(item.quantity) || 1) * (Number(item.unitPrice) || 0))
  }));
  const totalValue = values.reduce((sum, entry) => sum + entry.total, 0);

  let remainingToAllocate = loanPaid;
  values.forEach((entry, idx) => {
    const isLast = idx === values.length - 1;
    const share = totalValue > 0 ? (entry.total / totalValue) * loanPaid : 0;
    const allocated = isLast ? remainingToAllocate : Math.min(remainingToAllocate, round2(share));
    const paid = Math.max(0, Math.min(round2(allocated), entry.total));
    remainingToAllocate = round2(remainingToAllocate - paid);

    const item = entry.item;
    item.totalAmount = round2(entry.total);
    item.amountPaid = paid;
    item.outstandingBalance = round2(Math.max(0, entry.total - paid));
    item.status = computeItemStatus(entry.total, paid);
    item.paidAt = item.status === 'PAID' ? (item.paidAt || loan.paidAt || undefined) : undefined;
    item.updatedAt = new Date();
  });

  if (loan.status !== 'CANCELLED') {
    if (Number(loan.outstandingBalance) <= 0.001) loan.status = 'PAID';
    else if (loan.amountPaid > 0) loan.status = 'PARTIALLY_PAID';
    else loan.status = 'ACTIVE';
  }
};

/** Loads a name/id lookup once so SKU backfill avoids N+1 queries. */
const buildProductLookup = async (loans) => {
  const names = new Set();
  const ids = new Set();
  for (const loan of loans) {
    for (const item of loan.items || []) {
      if (item.productName) names.add(item.productName);
      if (item.product) ids.add(String(item.product));
    }
  }
  if (names.size === 0 && ids.size === 0) {
    return { byId: new Map(), byName: new Map() };
  }
  const products = await Product.find({
    $or: [
      { name: { $in: Array.from(names) } },
      { _id: { $in: Array.from(ids) } }
    ]
  }).select('_id name sku');

  const byId = new Map();
  const byName = new Map();
  for (const product of products) {
    byId.set(String(product._id), product);
    if (product.name) byName.set(product.name, product);
  }
  return { byId, byName };
};

const main = async () => {
  await connectDB();
  console.log(`Connected: ${mongoose.connection.host}`);

  const allLoans = await Loan.find({});
  const { byId, byName } = await buildProductLookup(allLoans);

  let updated = 0;
  let skipped = 0;
  let metadataOnly = 0;

  for (const loan of allLoans) {
    if (!Array.isArray(loan.items) || loan.items.length === 0) {
      skipped++;
      continue;
    }

    const needsFinancials = !financialsReady(loan);
    let changed = false;

    if (needsFinancials) {
      distributeLegacyFinancials(loan);
      changed = true;
    }

    loan.items.forEach((item, idx) => {
      const product = (item.product && byId.get(String(item.product))) || byName.get(item.productName);

      if (!item.product && product) {
        item.product = product._id;
        changed = true;
      }
      if (!item.productSku && product?.sku) {
        item.productSku = product.sku;
        changed = true;
      }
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
      if (item.status === 'PAID' && !item.paidAt) {
        item.paidAt = loan.paidAt || item.updatedAt || undefined;
        if (item.paidAt) changed = true;
      }
    });

    if (changed) {
      await loan.save();
      updated++;
      if (!needsFinancials) metadataOnly++;
      console.log(
        `Updated ${loan.loanNumber}: ${loan.items.length} item(s), paid ${loan.amountPaid}, ` +
        `outstanding ${loan.outstandingBalance}, status ${loan.status}${needsFinancials ? ' (financials rebuilt)' : ' (metadata only)'}`
      );
    } else {
      skipped++;
    }
  }

  // Backfill payment dates and safe single-product allocations.
  const pendingPayments = await Payment.find({
    $or: [
      { paymentDate: { $exists: false } },
      { paymentDate: null },
      { loanItemIndex: { $exists: false } },
      { loanItemIndex: null }
    ]
  });

  let paymentsUpdated = 0;
  let leftForReconciliation = 0;
  const loanCache = new Map();

  for (const payment of pendingPayments) {
    const set = {};
    if (!payment.paymentDate) set.paymentDate = payment.createdAt || new Date();

    const hasIndex = payment.loanItemIndex !== undefined && payment.loanItemIndex !== null;
    if (!hasIndex && payment.loan) {
      const loanKey = String(payment.loan);
      let loan = loanCache.get(loanKey);
      if (loan === undefined) {
        loan = await Loan.findById(payment.loan).select('items').lean();
        loanCache.set(loanKey, loan);
      }
      if (loan) {
        const activeIndices = [];
        (loan.items || []).forEach((item, idx) => {
          if ((item.status || 'UNPAID') !== 'REMOVED') activeIndices.push(idx);
        });
        if (activeIndices.length === 1) {
          const idx = activeIndices[0];
          set.loanItemIndex = idx;
          set.loanItemName = loan.items[idx].productName;
        } else if (activeIndices.length > 1) {
          leftForReconciliation++;
        }
      }
    } else if (hasIndex && payment.loan && !payment.loanItemName) {
      const loanKey = String(payment.loan);
      let loan = loanCache.get(loanKey);
      if (loan === undefined) {
        loan = await Loan.findById(payment.loan).select('items').lean();
        loanCache.set(loanKey, loan);
      }
      const item = loan?.items?.[payment.loanItemIndex];
      if (item?.productName) set.loanItemName = item.productName;
    }

    if (Object.keys(set).length > 0) {
      await payment.updateOne({ $set: set });
      paymentsUpdated++;
    }
  }

  console.log(`\nLoans: ${updated} updated (${metadataOnly} metadata only), ${skipped} unchanged.`);
  console.log(`Payments: ${paymentsUpdated} updated, ${leftForReconciliation} multi-product legacy payment(s) kept unallocated for reconciliation.`);

  await mongoose.disconnect();
  await stopLocalMongo();
};

main().catch(async (err) => {
  console.error('Migration failed:', err);
  await stopLocalMongo().catch(() => {});
  process.exit(1);
});
