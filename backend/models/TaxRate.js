const mongoose = require('mongoose');

/**
 * A configurable tax rate. No rate is assumed by the application: an
 * administrator must create the rates that apply to the business, with an
 * effective date range and (for purchases) an input-VAT recoverability flag.
 */
const taxRateSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    ratePercent: { type: Number, required: true, min: 0, max: 100 },
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'TaxCategory' },
    appliesTo: { type: String, enum: ['PURCHASE', 'SALES', 'BOTH'], default: 'BOTH' },
    inputRecoverable: { type: Boolean, default: true },
    effectiveFrom: { type: Date, required: true, default: Date.now },
    effectiveTo: { type: Date },
    isDefaultPurchase: { type: Boolean, default: false },
    isDefaultSales: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    notes: { type: String, trim: true, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

taxRateSchema.index({ code: 1 }, { unique: true });
taxRateSchema.index({ appliesTo: 1, isActive: 1, effectiveFrom: -1 });

module.exports = mongoose.model('TaxRate', taxRateSchema);
