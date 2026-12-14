const StockTransaction = require('../models/StockTransaction');
const Product = require('../models/Product');
const Sale = require('../models/Sale');
const { buildFifoAnalysis } = require('./fifoCostingService');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const IN_TYPES = ['STOCK_IN', 'STOCK_IN_ON_DEMAND', 'RETURN', 'OPENING_STOCK'];
const SELL_TYPES = ['SALE', 'ON_DEMAND_SALE'];
const CONSUME_TYPES = ['DAMAGED', 'LOST', 'STOCK_IN_REVERSE', 'TRANSFER'];

const defaultSaleTypes = () => new Set(['NORMAL', 'ORDER', 'ON_DEMAND']);

/**
 * Weighted-average-cost replay. Mirrors the FIFO engine contract:
 * - purchases add quantity at their actual cost,
 * - sales/consumption leave at the current weighted average,
 * - only sales inside the requested period contribute to COGS,
 * - unsold quantity stays as inventory value.
 */
const replayWac = ({ movements, productMap, saleMeta, cancelItemCosts, fromMs, toMs, attributedTypes }) => {
  const registers = new Map();

  const regFor = (mov) => {
    const pid = String(mov.product || mov.productId);
    if (!registers.has(pid)) {
      const prod = productMap.get(pid);
      registers.set(pid, {
        pid,
        productId: mov.product,
        name: mov.productName || prod?.name || '',
        sku: mov.sku || prod?.sku || '',
        unit: prod?.unit || 'piece',
        qty: 0,
        value: 0,
        soldQty: 0,
        soldCost: 0,
        unmatchedSoldQty: 0,
        consumedNonSaleQty: 0
      });
    }
    return registers.get(pid);
  };

  const average = (reg) => {
    if (reg.qty > 0) return reg.value / reg.qty;
    return productMap.get(reg.pid)?.buyingPrice || 0;
  };

  const take = (reg, qty) => {
    const q = Math.max(0, Number(qty) || 0);
    const unitCost = average(reg);
    const consumed = Math.min(q, Math.max(0, reg.qty));
    reg.qty = Math.max(0, reg.qty - consumed);
    reg.value = Math.max(0, reg.value - consumed * unitCost);
    // If stock was negative (legacy data), cost the remainder at the fallback.
    return { consumed, cost: q * unitCost };
  };

  for (const mov of movements) {
    const reg = regFor(mov);
    const t = mov.createdAt ? new Date(mov.createdAt).getTime() : 0;
    const inPeriod = (!fromMs || t >= fromMs) && (!toMs || t <= toMs);

    if (IN_TYPES.includes(mov.type)) {
      const cost = Number(mov.unitPrice) > 0 ? Number(mov.unitPrice) : (productMap.get(reg.pid)?.buyingPrice || 0);
      const qty = Number(mov.quantity) || 0;
      reg.qty += qty;
      reg.value += qty * cost;
      continue;
    }

    if (mov.type === 'SALE_CANCEL') {
      let cost = productMap.get(reg.pid)?.buyingPrice || 0;
      const itemCost = cancelItemCosts.get(mov.reference)?.get(reg.pid);
      if (Number(itemCost) > 0) cost = Number(itemCost);
      const qty = Number(mov.quantity) || 0;
      reg.qty += qty;
      reg.value += qty * cost;
      continue;
    }

    if (SELL_TYPES.includes(mov.type)) {
      const meta = mov.sale ? saleMeta.get(String(mov.sale)) : null;
      const saleType = meta?.saleType || 'NORMAL';
      const isCancelled = meta?.status === 'CANCELLED';
      const qty = Number(mov.quantity) || 0;
      const result = take(reg, qty);
      if (inPeriod && !isCancelled && attributedTypes.has(saleType)) {
        const unmatched = Math.max(0, qty - result.consumed);
        const fallback = productMap.get(reg.pid)?.buyingPrice || 0;
        reg.soldQty += qty;
        reg.soldCost += result.cost + unmatched * fallback;
        reg.unmatchedSoldQty += unmatched;
      }
      continue;
    }

    if (CONSUME_TYPES.includes(mov.type)) {
      const qty = Number(mov.quantity) || 0;
      take(reg, qty);
      reg.consumedNonSaleQty += qty;
      continue;
    }

    if (mov.type === 'ADJUSTMENT') {
      const diff = Number(mov.quantity) || 0;
      if (diff > 0) {
        const cost = productMap.get(reg.pid)?.buyingPrice || 0;
        reg.qty += diff;
        reg.value += diff * cost;
      } else {
        take(reg, -diff);
        reg.consumedNonSaleQty += -diff;
      }
      continue;
    }

    if (mov.type === 'ADJUSTMENT_REVERSE') {
      const qty = Math.max(0, -(Number(mov.quantity) || 0));
      take(reg, qty);
      reg.consumedNonSaleQty += qty;
    }
  }

  return registers;
};

const buildWacAnalysis = async ({ from, to, productIds, saleTypes }) => {
  const attributedTypes = saleTypes && saleTypes.length ? new Set(saleTypes) : defaultSaleTypes();
  const filter = productIds && productIds.length ? { product: { $in: productIds } } : {};
  const movements = await StockTransaction.find(filter).sort({ createdAt: 1, _id: 1 }).lean();
  if (!movements.length) {
    return { method: 'WAC', products: [], totals: { soldQty: 0, soldCost: 0, unmatchedSoldQty: 0, remainingQty: 0, remainingCost: 0 } };
  }

  const productIdSet = [...new Set(movements.map((m) => String(m.product || m.productId)).filter(Boolean))];
  const products = await Product.find({ _id: { $in: productIdSet } }).select('name sku unit buyingPrice').lean();
  const productMap = new Map(products.map((p) => [String(p._id), p]));

  const sellSaleIds = [...new Set(movements.filter((m) => SELL_TYPES.includes(m.type)).map((m) => m.sale).filter(Boolean))];
  const saleMeta = new Map();
  if (sellSaleIds.length) {
    const sales = await Sale.find({ _id: { $in: sellSaleIds } }).select('saleType status').lean();
    for (const s of sales) saleMeta.set(String(s._id), s);
  }

  const cancelRefs = [...new Set(movements.filter((m) => m.type === 'SALE_CANCEL' && m.reference).map((m) => m.reference))];
  const cancelItemCosts = new Map();
  if (cancelRefs.length) {
    const sales = await Sale.find({ saleNumber: { $in: cancelRefs } }).select('saleNumber items').lean();
    for (const s of sales) {
      const byProduct = new Map();
      for (const it of s.items || []) {
        if (!it.product) continue;
        byProduct.set(String(it.product), Number(it.costPriceAtSale) || 0);
      }
      cancelItemCosts.set(s.saleNumber, byProduct);
    }
  }

  const fromMs = from ? new Date(from).getTime() : null;
  const toMs = to ? new Date(to).getTime() : null;
  const registers = replayWac({ movements, productMap, saleMeta, cancelItemCosts, fromMs, toMs, attributedTypes });

  const out = [];
  for (const reg of registers.values()) {
    out.push({
      productId: reg.productId,
      pid: reg.pid,
      name: reg.name,
      sku: reg.sku,
      unit: reg.unit,
      soldQty: round2(reg.soldQty),
      soldCost: round2(reg.soldCost),
      unmatchedSoldQty: round2(reg.unmatchedSoldQty),
      unmatchedSoldCost: round2(reg.unmatchedSoldQty * (productMap.get(reg.pid)?.buyingPrice || 0)),
      consumedNonSaleQty: round2(reg.consumedNonSaleQty),
      batchesConsumed: 0,
      batchesRemaining: 0,
      remainingQty: round2(reg.qty),
      remainingCost: round2(reg.value)
    });
  }

  return {
    method: 'WAC',
    products: out,
    totals: {
      soldQty: round2(out.reduce((s, p) => s + p.soldQty, 0)),
      soldCost: round2(out.reduce((s, p) => s + p.soldCost, 0)),
      unmatchedSoldQty: round2(out.reduce((s, p) => s + p.unmatchedSoldQty, 0)),
      remainingQty: round2(out.reduce((s, p) => s + p.remainingQty, 0)),
      remainingCost: round2(out.reduce((s, p) => s + p.remainingCost, 0))
    }
  };
};

/**
 * Unified costing entry point used by every financial report.
 * method: 'FIFO' | 'WAC'
 */
const buildCostingAnalysis = async ({ method = 'FIFO', from, to, productIds, saleTypes } = {}) => {
  const selected = String(method).toUpperCase() === 'WAC' ? 'WAC' : 'FIFO';
  if (selected === 'WAC') {
    return buildWacAnalysis({ from, to, productIds, saleTypes });
  }
  const result = await buildFifoAnalysis({ from, to, productIds, saleTypes });
  const remainingQty = round2((result.products || []).reduce((s, p) => s + (Number(p.remainingQty) || 0), 0));
  const remainingCost = round2((result.products || []).reduce((s, p) => s + (Number(p.remainingCost) || 0), 0));
  return {
    method: 'FIFO',
    ...result,
    totals: {
      ...result.totals,
      remainingQty,
      remainingCost
    }
  };
};

module.exports = { buildCostingAnalysis, buildWacAnalysis };
