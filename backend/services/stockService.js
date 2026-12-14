const mongoose = require('mongoose');
const Product = require('../models/Product');
const StockTransaction = require('../models/StockTransaction');
const ApiError = require('../utils/ApiError');
const { checkLowStock } = require('./notificationService');

const IN_TYPES = ['STOCK_IN', 'STOCK_IN_ON_DEMAND', 'RETURN', 'OPENING_STOCK'];
const OUT_TYPES = ['SALE', 'ON_DEMAND_SALE', 'DAMAGED', 'LOST', 'STOCK_IN_REVERSE'];

/**
 * Applies a stock movement to a product, creating a traceable transaction.
 * quantity must be positive, except for ADJUSTMENT where it is a signed difference.
 *
 * Stock balance changes use conditional atomic updates:
 *   - OUT movements only succeed when quantity >= requested amount
 *   - ADJUSTMENT only succeeds when the resulting balance is >= 0
 * This prevents lost updates and negative inventory when several users sell or
 * adjust the same product at the same time. When a Mongoose session is supplied,
 * the atomic update and the transaction document join the same transaction.
 */
const applyStockMovement = async ({
  productId,
  type,
  quantity,
  reason,
  reference,
  unitPrice = 0,
  supplier = null,
  sale = null,
  user,
  session
}) => {
  const amount = Number(quantity);
  const isAdjustment = type === 'ADJUSTMENT' || type === 'ADJUSTMENT_REVERSE';

  if (isAdjustment) {
    if (!Number.isFinite(amount) || amount === 0) {
      throw new ApiError(400, 'Adjustment difference cannot be zero.');
    }
  } else if (!Number.isFinite(amount) || amount <= 0) {
    throw new ApiError(400, 'Quantity must be greater than zero.');
  }

  const before = await Product.findById(productId).session(session);
  if (!before) throw new ApiError(404, 'Product not found.');

  let delta;
  let filter;
  if (IN_TYPES.includes(type) || type === 'SALE_CANCEL') {
    delta = amount;
    filter = { _id: productId };
  } else if (OUT_TYPES.includes(type) || type === 'TRANSFER') {
    delta = -amount;
    filter = { _id: productId, quantity: { $gte: amount } };
  } else if (isAdjustment) {
    delta = amount;
    filter = amount < 0 ? { _id: productId, quantity: { $gte: -amount } } : { _id: productId };
  } else {
    throw new ApiError(400, `Unknown stock transaction type: ${type}`);
  }

  const product = await Product.findOneAndUpdate(
    filter,
    { $inc: { quantity: delta } },
    { new: true, session }
  );

  if (!product) {
    throw new ApiError(
      400,
      `Insufficient stock for "${before.name}". Available: ${before.quantity}, requested: ${amount}.`
    );
  }

  await StockTransaction.create(
    [{
      product: product._id,
      productName: product.name,
      sku: product.sku,
      type,
      quantity,
      previousQuantity: before.quantity,
      newQuantity: product.quantity,
      unitPrice,
      reason,
      reference,
      supplier,
      sale,
      performedBy: user._id
    }],
    { session }
  );

  await checkLowStock(product, session);

  return { product, transaction: { previousQuantity: before.quantity, newQuantity: product.quantity } };
};

module.exports = { applyStockMovement };
