const mongoose = require('mongoose');

/**
 * Append-only audit trail for financial actions. Unlike the general AuditLog,
 * this stores the before/after value and the reason for a correction so a
 * reviewer can reconstruct exactly what changed.
 */
const financialAuditLogSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    userName: { type: String, trim: true, default: '' },
    action: { type: String, required: true, index: true },
    entity: { type: String, required: true, index: true },
    entityId: { type: mongoose.Schema.Types.Mixed },
    description: { type: String, trim: true, default: '' },
    previousValue: { type: mongoose.Schema.Types.Mixed },
    newValue: { type: mongoose.Schema.Types.Mixed },
    reason: { type: String, trim: true, default: '' }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

financialAuditLogSchema.index({ createdAt: -1 });
financialAuditLogSchema.index({ entity: 1, entityId: 1 });

module.exports = mongoose.model('FinancialAuditLog', financialAuditLogSchema);
