const mongoose = require('mongoose');

const loanSchema = new mongoose.Schema(
  {
    loanNumber: { type: String, unique: true, index: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
    customerName: { type: String },
    customerPhone: { type: String },
    sale: { type: mongoose.Schema.Types.ObjectId, ref: 'Sale' },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    onDemand: { type: mongoose.Schema.Types.ObjectId, ref: 'OnDemand' },
    saleNumber: { type: String },
    orderNumber: { type: String },
    onDemandNumber: { type: String },
    items: [
      {
        product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
        productName: { type: String, required: true },
        productSku: { type: String, trim: true },
        // Index of the matching item on the original Sale document. Sale items use
        // _id:false, so this is the stable link back to the originating sale line.
        saleItemIndex: { type: Number },
        quantity: { type: Number, required: true },
        unitPrice: { type: Number, required: true },
        totalAmount: { type: Number, default: 0 },
        amountPaid: { type: Number, default: 0, min: 0 },
        outstandingBalance: { type: Number, default: 0, min: 0 },
        // Original date the product was taken on credit. Kept per product so a
        // customer's older debts never inherit the date of a newer loan.
        borrowedAt: { type: Date, default: Date.now },
        paidAt: { type: Date },
        status: {
          // UNPAID is the current label; ACTIVE is kept for legacy records.
          type: String,
          enum: ['UNPAID', 'ACTIVE', 'PARTIALLY_PAID', 'PAID', 'REMOVED'],
          default: 'UNPAID'
        },
        removedAt: { type: Date },
        removeReason: { type: String },
        createdAt: { type: Date, default: Date.now },
        updatedAt: { type: Date, default: Date.now }
      }
    ],
    totalAmount: { type: Number, required: true, min: 0 },
    amountPaid: { type: Number, default: 0, min: 0 },
    outstandingBalance: { type: Number, default: 0, min: 0 },
    dueDate: { type: Date },
    paidAt: { type: Date },
    status: {
      type: String,
      enum: ['ACTIVE', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'],
      default: 'ACTIVE'
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    cancelReason: { type: String }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Loan', loanSchema);
