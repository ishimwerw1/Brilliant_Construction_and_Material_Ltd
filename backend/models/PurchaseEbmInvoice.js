const mongoose = require('mongoose');
const { ebmItemSchema, ebmDocumentAttachmentSchema, normalizeInvoiceNumber } = require('./ebmSchemas');

const purchaseEbmInvoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, required: true, trim: true },
    normalizedInvoiceNumber: { type: String, required: true, index: true },
    invoiceDate: { type: Date, required: true, default: Date.now },

    supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier' },
    supplierName: { type: String, required: true, trim: true },
    supplierTin: { type: String, trim: true, default: '', index: true },
    supplierContactName: { type: String, trim: true, default: '' },
    supplierPhone: { type: String, trim: true, default: '' },
    supplierEmail: { type: String, trim: true, lowercase: true, default: '' },

    currency: { type: String, default: 'RWF', trim: true },
    invoiceType: {
      type: String,
      enum: ['PURCHASE', 'IMPORT', 'LOCAL', 'CREDIT_NOTE', 'OTHER'],
      default: 'PURCHASE'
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

    purchase: { type: mongoose.Schema.Types.ObjectId, ref: 'Purchase' },
    relatedPurchaseNumber: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, default: '' },

    status: { type: String, enum: ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'VOID'], default: 'PENDING_REVIEW', index: true },
    source: { type: String, enum: ['MANUAL', 'OCR'], default: 'MANUAL' },
    document: { type: mongoose.Schema.Types.ObjectId, ref: 'InvoiceDocument' },
    attachment: { type: ebmDocumentAttachmentSchema },

    duplicateStatus: { type: String, enum: ['NONE', 'SUSPECTED', 'ACKNOWLEDGED'], default: 'NONE' },
    duplicateOf: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseEbmInvoice' },
    duplicateReason: { type: String, trim: true, default: '' },
    duplicateAcknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    duplicateAcknowledgedAt: { type: Date },

    reconciliationStatus: {
      type: String,
      enum: ['UNRECONCILED', 'UNMATCHED', 'MATCHED', 'PARTIALLY_MATCHED', 'MISMATCH', 'PENDING_REVIEW', 'VOID'],
      default: 'UNRECONCILED',
      index: true
    },
    matchedPurchase: { type: mongoose.Schema.Types.ObjectId, ref: 'Purchase' },

    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    voidedAt: { type: Date },
    voidReason: { type: String, trim: true, default: '' },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

purchaseEbmInvoiceSchema.pre('validate', function setNormalized() {
  this.normalizedInvoiceNumber = normalizeInvoiceNumber(this.invoiceNumber);
});

purchaseEbmInvoiceSchema.index({ supplierTin: 1, normalizedInvoiceNumber: 1, invoiceDate: 1 });
purchaseEbmInvoiceSchema.index({ invoiceDate: -1 });
purchaseEbmInvoiceSchema.index({ supplier: 1 });
purchaseEbmInvoiceSchema.index({ createdAt: -1 });

module.exports = mongoose.model('PurchaseEbmInvoice', purchaseEbmInvoiceSchema);
