const mongoose = require('mongoose');
const { ebmItemSchema, ebmDocumentAttachmentSchema, normalizeInvoiceNumber } = require('./ebmSchemas');

const salesEbmInvoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, required: true, trim: true },
    normalizedInvoiceNumber: { type: String, required: true, index: true },
    invoiceDate: { type: Date, required: true, default: Date.now },

    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
    customerName: { type: String, required: true, trim: true },
    customerTin: { type: String, trim: true, default: '', index: true },
    customerPhone: { type: String, trim: true, default: '' },
    customerEmail: { type: String, trim: true, lowercase: true, default: '' },

    currency: { type: String, default: 'RWF', trim: true },
    invoiceType: {
      type: String,
      enum: ['SALE', 'CREDIT_NOTE', 'OTHER'],
      default: 'SALE'
    },
    items: {
      type: [ebmItemSchema],
      validate: [(v) => Array.isArray(v) && v.length > 0, 'At least one invoice item is required.']
    },

    subtotal: { type: Number, required: true, min: 0 },
    discountTotal: { type: Number, default: 0, min: 0 },
    taxableAmount: { type: Number, required: true, min: 0 },
    vatAmount: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },

    paymentStatus: { type: String, enum: ['PAID', 'PARTIALLY_PAID', 'UNPAID'], default: 'UNPAID' },
    amountPaid: { type: Number, default: 0, min: 0 },
    paymentMethod: { type: String, enum: ['CASH', 'MOMO', 'BANK', 'CREDIT', 'OTHER'], default: 'CASH' },

    sale: { type: mongoose.Schema.Types.ObjectId, ref: 'Sale' },
    relatedSaleNumber: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, default: '' },

    status: { type: String, enum: ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'VOID'], default: 'PENDING_REVIEW', index: true },
    source: { type: String, enum: ['MANUAL', 'OCR'], default: 'MANUAL' },
    document: { type: mongoose.Schema.Types.ObjectId, ref: 'InvoiceDocument' },
    attachment: { type: ebmDocumentAttachmentSchema },

    duplicateStatus: { type: String, enum: ['NONE', 'SUSPECTED', 'ACKNOWLEDGED'], default: 'NONE' },
    duplicateOf: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesEbmInvoice' },
    duplicateReason: { type: String, trim: true, default: '' },
    duplicateAcknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    duplicateAcknowledgedAt: { type: Date },

    reconciliationStatus: {
      type: String,
      enum: ['UNRECONCILED', 'UNMATCHED', 'MATCHED', 'PARTIALLY_MATCHED', 'MISMATCH', 'PENDING_REVIEW', 'VOID'],
      default: 'UNRECONCILED',
      index: true
    },
    matchedSale: { type: mongoose.Schema.Types.ObjectId, ref: 'Sale' },

    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    voidedAt: { type: Date },
    voidReason: { type: String, trim: true, default: '' },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

salesEbmInvoiceSchema.pre('validate', function setNormalized() {
  this.normalizedInvoiceNumber = normalizeInvoiceNumber(this.invoiceNumber);
});

salesEbmInvoiceSchema.index({ customerTin: 1, normalizedInvoiceNumber: 1, invoiceDate: 1 });
salesEbmInvoiceSchema.index({ invoiceDate: -1 });
salesEbmInvoiceSchema.index({ customer: 1 });
salesEbmInvoiceSchema.index({ createdAt: -1 });

module.exports = mongoose.model('SalesEbmInvoice', salesEbmInvoiceSchema);
