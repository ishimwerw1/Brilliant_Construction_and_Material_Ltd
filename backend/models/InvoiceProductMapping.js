const mongoose = require('mongoose');

const invoiceProductMappingSchema = new mongoose.Schema(
  {
    invoiceType: { type: String, enum: ['PURCHASE', 'SALES', 'BOTH'], default: 'BOTH' },
    rawName: { type: String, required: true, trim: true },
    rawSku: { type: String, trim: true, default: '' },
    normalizedName: { type: String, required: true, trim: true, index: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier' },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
    usageCount: { type: Number, default: 0, min: 0 },
    lastUsedAt: { type: Date },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

invoiceProductMappingSchema.index({ invoiceType: 1, normalizedName: 1, rawSku: 1 });

module.exports = mongoose.model('InvoiceProductMapping', invoiceProductMappingSchema);
