const mongoose = require('mongoose');

const discrepancySchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    invoiceValue: { type: mongoose.Schema.Types.Mixed },
    systemValue: { type: mongoose.Schema.Types.Mixed },
    itemIndex: { type: Number }
  },
  { _id: false }
);

const itemMatchSchema = new mongoose.Schema(
  {
    invoiceItemIndex: { type: Number, required: true },
    systemItemIndex: { type: Number },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    productName: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: ['MATCHED', 'QUANTITY_MISMATCH', 'AMOUNT_MISMATCH', 'UNMAPPED', 'MISSING_IN_SYSTEM'],
      default: 'UNMAPPED'
    },
    invoiceQuantity: { type: Number, default: 0 },
    systemQuantity: { type: Number, default: 0 },
    invoiceAmount: { type: Number, default: 0 },
    systemAmount: { type: Number, default: 0 }
  },
  { _id: false }
);

const reconciliationSchema = new mongoose.Schema(
  {
    invoiceType: { type: String, enum: ['PURCHASE', 'SALES'], required: true, index: true },
    purchaseInvoice: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseEbmInvoice' },
    salesInvoice: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesEbmInvoice' },
    invoiceNumber: { type: String, trim: true, default: '' },
    transactionModel: { type: String, enum: ['Purchase', 'Sale', 'NONE'], default: 'NONE' },
    transaction: { type: mongoose.Schema.Types.ObjectId, refPath: 'transactionModel' },
    transactionNumber: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: ['MATCHED', 'PARTIALLY_MATCHED', 'UNMATCHED', 'MISMATCH', 'PENDING_REVIEW', 'VOID'],
      default: 'UNMATCHED',
      index: true
    },
    method: { type: String, enum: ['AUTO', 'MANUAL'], default: 'AUTO' },
    score: { type: Number, default: 0, min: 0, max: 100 },
    discrepancies: { type: [discrepancySchema], default: [] },
    itemMatches: { type: [itemMatchSchema], default: [] },
    candidates: { type: [mongoose.Schema.Types.Mixed], default: [] },
    resolved: { type: Boolean, default: false },
    resolutionNote: { type: String, trim: true, default: '' },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: { type: Date },
    matchedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    matchedAt: { type: Date, default: Date.now },
    history: {
      type: [
        {
          status: String,
          method: String,
          score: Number,
          note: String,
          user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
          userName: String,
          at: { type: Date, default: Date.now }
        }
      ],
      default: []
    }
  },
  { timestamps: true }
);

reconciliationSchema.index({ invoiceType: 1, purchaseInvoice: 1, salesInvoice: 1 });
reconciliationSchema.index({ updatedAt: -1 });

module.exports = mongoose.model('InvoiceReconciliation', reconciliationSchema);
