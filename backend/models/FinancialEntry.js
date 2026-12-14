const mongoose = require('mongoose');

/**
 * Non-operating income / expense entries (interest, asset sales, penalties...).
 * Used by the P&L engine so "Other Income" and "Other Expenses" are backed by
 * real records instead of hardcoded values.
 */
const financialEntrySchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['INCOME', 'EXPENSE'], required: true, index: true },
    category: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 0.01 },
    date: { type: Date, required: true, default: Date.now, index: true },
    description: { type: String, trim: true, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

financialEntrySchema.index({ date: -1 });

module.exports = mongoose.model('FinancialEntry', financialEntrySchema);
