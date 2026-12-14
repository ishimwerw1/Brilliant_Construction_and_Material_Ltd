const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema(
  {
    paymentNumber: { type: String, unique: true, index: true },
    amount: { type: Number, required: true, min: 1 },
    method: { type: String, enum: ['CASH', 'MOMO', 'BANK'], required: true },
    reference: { type: String, trim: true },
    type: { type: String, enum: ['SALE_PAYMENT', 'LOAN_REPAYMENT', 'ORDER_PAYMENT', 'ON_DEMAND_PAYMENT'], default: 'SALE_PAYMENT' },
    sale: { type: mongoose.Schema.Types.ObjectId, ref: 'Sale' },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    onDemand: { type: mongoose.Schema.Types.ObjectId, ref: 'OnDemand' },
    loan: { type: mongoose.Schema.Types.ObjectId, ref: 'Loan' },
    loanItemIndex: { type: Number },
    loanItemName: { type: String },
    // Effective date the money was received (may be back-dated by an admin).
    paymentDate: { type: Date, default: Date.now, index: true },
    // Client-supplied key used to make repayment submissions idempotent.
    idempotencyKey: { type: String, trim: true, unique: true, sparse: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
    customerName: { type: String },
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    notes: { type: String, trim: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Payment', paymentSchema);
