const mongoose = require('mongoose');

/**
 * Shared EBM invoice line schema. Values are calculated on the server; the
 * client cannot submit its own totals. Keeping one schema for both purchase and
 * sales invoices guarantees identical rounding and VAT treatment.
 */
const ebmItemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    productName: { type: String, required: true, trim: true },
    sku: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, default: '' },
    quantity: { type: Number, required: true, min: 0.0001 },
    unit: { type: String, trim: true, default: 'piece' },
    unitPrice: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    taxCategory: { type: mongoose.Schema.Types.ObjectId, ref: 'TaxCategory' },
    taxRate: { type: mongoose.Schema.Types.ObjectId, ref: 'TaxRate' },
    taxRatePercent: { type: Number, default: 0, min: 0, max: 100 },
    taxCode: { type: String, trim: true, default: '' },
    taxableAmount: { type: Number, required: true, min: 0 },
    vatAmount: { type: Number, default: 0, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 },
    vatRecoverable: { type: Boolean, default: true },
    extracted: { type: Boolean, default: false },
    extractionConfidence: { type: Number, default: 0, min: 0, max: 1 }
  },
  { _id: false }
);

const ebmDocumentAttachmentSchema = new mongoose.Schema(
  {
    originalName: { type: String, trim: true },
    storedName: { type: String, trim: true },
    mimeType: { type: String, trim: true },
    size: { type: Number, default: 0 },
    sha256: { type: String, trim: true },
    uploadedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const normalizeInvoiceNumber = (value = '') => String(value).toUpperCase().replace(/[^A-Z0-9]/g, '');

module.exports = { ebmItemSchema, ebmDocumentAttachmentSchema, normalizeInvoiceNumber };
