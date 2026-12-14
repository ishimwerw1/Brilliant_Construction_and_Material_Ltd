const FinancialAuditLog = require('../models/FinancialAuditLog');

const FINANCIAL_ACTIONS = {
  INVOICE_CREATE: 'INVOICE_CREATE',
  INVOICE_UPDATE: 'INVOICE_UPDATE',
  INVOICE_APPROVE: 'INVOICE_APPROVE',
  INVOICE_VOID: 'INVOICE_VOID',
  INVOICE_DUPLICATE_ACKNOWLEDGED: 'INVOICE_DUPLICATE_ACKNOWLEDGED',
  INVOICE_DOCUMENT_UPLOAD: 'INVOICE_DOCUMENT_UPLOAD',
  INVOICE_EXTRACT: 'INVOICE_EXTRACT',
  RECONCILIATION_RUN: 'RECONCILIATION_RUN',
  RECONCILIATION_MATCH: 'RECONCILIATION_MATCH',
  RECONCILIATION_RESOLVE: 'RECONCILIATION_RESOLVE',
  PRODUCT_MAPPING_CREATE: 'PRODUCT_MAPPING_CREATE',
  SETTINGS_UPDATE: 'SETTINGS_UPDATE',
  TAX_RATE_CREATE: 'TAX_RATE_CREATE',
  TAX_RATE_UPDATE: 'TAX_RATE_UPDATE',
  TAX_RATE_DELETE: 'TAX_RATE_DELETE',
  TAX_CATEGORY_CREATE: 'TAX_CATEGORY_CREATE',
  FINANCIAL_ENTRY_CREATE: 'FINANCIAL_ENTRY_CREATE',
  FINANCIAL_ENTRY_DELETE: 'FINANCIAL_ENTRY_DELETE',
  REPORT_EXPORT: 'REPORT_EXPORT'
};

const logFinancialAction = async ({
  user,
  action,
  entity,
  entityId,
  description = '',
  previousValue,
  newValue,
  reason = ''
}) => {
  try {
    await FinancialAuditLog.create({
      user: user?._id,
      userName: user?.fullName || user?.username || 'system',
      action,
      entity,
      entityId,
      description,
      previousValue,
      newValue,
      reason
    });
  } catch (err) {
    // The audit trail must never break a financial operation, but the failure
    // is surfaced in the server log for investigation.
    console.error('[financial-audit] Failed to write audit log:', err.message);
  }
};

module.exports = { FinancialAuditLog, FINANCIAL_ACTIONS, logFinancialAction };
