const mongoose = require('mongoose');

const invoiceDocumentSchema = new mongoose.Schema(
  {
    invoiceType: { type: String, enum: ['PURCHASE', 'SALES'], required: true, index: true },
    originalName: { type: String, required: true, trim: true },
    storedName: { type: String, required: true, trim: true },
    relativePath: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    size: { type: Number, required: true, min: 0 },
    sha256: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ['UPLOADED', 'EXTRACTED', 'ATTACHED', 'EXTRACTION_FAILED', 'REVIEWED'],
      default: 'UPLOADED',
      index: true
    },
    extraction: { type: mongoose.Schema.Types.Mixed },
    extractionConfidence: { type: Number, default: 0, min: 0, max: 1 },
    extractionWarnings: { type: [String], default: [] },
    extractionProvider: { type: String, trim: true, default: '' },
    extractedAt: { type: Date },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    purchaseInvoice: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseEbmInvoice' },
    salesInvoice: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesEbmInvoice' },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

invoiceDocumentSchema.index({ createdAt: -1 });

module.exports = mongoose.model('InvoiceDocument', invoiceDocumentSchema);
