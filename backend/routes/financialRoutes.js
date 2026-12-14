const router = require('express').Router();
const c = require('../controllers/financialController');
const { protect, authorize } = require('../middleware/auth');
const financialUpload = require('../middleware/financialUpload');

router.use(protect);

// Dashboard and analysis
router.get('/dashboard', authorize('financial.read'), c.dashboard);
router.get('/profit-loss', authorize('financial.read'), c.profitLoss);
router.get('/profit-trend', authorize('financial.read'), c.profitTrend);
router.get('/vat', authorize('financial.read'), c.vat);

// EBM invoices
router.get('/invoices/summary', authorize('financial.read'), c.invoiceSummary);
router.get('/invoices/:type', authorize('financial.read'), c.listInvoices);
router.post('/invoices/:type', authorize('financial.invoices.create'), c.createInvoice);
router.get('/invoices/:type/:id', authorize('financial.read'), c.getInvoice);
router.put('/invoices/:type/:id', authorize('financial.invoices.update'), c.updateInvoice);
router.post('/invoices/:type/:id/approve', authorize('financial.invoices.approve'), c.approveInvoice);
router.post('/invoices/:type/:id/void', authorize('financial.invoices.void'), c.voidInvoice);
router.post(
  '/invoices/:type/:id/link',
  authorize('financial.invoices.update', 'financial.reconcile'),
  c.linkInvoice
);

// Documents
router.post(
  '/documents',
  authorize('financial.invoices.create', 'financial.invoices.update'),
  financialUpload.single('file'),
  c.uploadDocument
);
router.get('/documents', authorize('financial.read'), c.listDocuments);
router.get('/documents/:id/preview', authorize('financial.read'), c.previewDocument);
router.get('/documents/:id', authorize('financial.read'), c.getDocument);

// Reconciliation
router.post('/reconciliation/run', authorize('financial.reconcile'), c.runReconciliation);
router.get('/reconciliation', authorize('financial.read'), c.listReconciliations);
router.get('/reconciliation/candidates', authorize('financial.reconcile'), c.candidates);
router.get('/reconciliation/:id', authorize('financial.read'), c.getReconciliation);
router.post('/reconciliation/:id/match', authorize('financial.reconcile'), c.manualMatch);
router.post('/reconciliation/:id/resolve', authorize('financial.reconcile'), c.resolveReconciliation);

// Product mappings
router.get('/product-mappings', authorize('financial.read'), c.listProductMappings);
router.post('/product-mappings', authorize('financial.reconcile'), c.createProductMapping);

// Reports and exports
router.get('/reports/:report/export', authorize('financial.export'), c.exportReport);
router.get('/reports/:report', authorize('financial.read'), c.getReport);

// Settings & tax configuration
router.get('/settings', authorize('financial.read'), c.getSettings);
router.put('/settings', authorize('financial.settings.manage'), c.updateSettings);
router.get('/tax-categories', authorize('financial.read'), c.listTaxCategories);
router.post('/tax-categories', authorize('financial.tax.manage'), c.createTaxCategory);
router.get('/tax-rates', authorize('financial.read'), c.listTaxRates);
router.get('/tax-rates/form', authorize('financial.read'), c.taxRatesForForm);
router.post('/tax-rates', authorize('financial.tax.manage'), c.createTaxRate);
router.put('/tax-rates/:id', authorize('financial.tax.manage'), c.updateTaxRate);
router.delete('/tax-rates/:id', authorize('financial.tax.manage'), c.deleteTaxRate);

// Other income / expenses
router.get('/entries', authorize('financial.read'), c.listEntries);
router.post('/entries', authorize('financial.entries.manage'), c.createEntry);
router.delete('/entries/:id', authorize('financial.entries.manage'), c.deleteEntry);

// Audit trail
router.get('/audit-logs', authorize('financial.read'), c.listAuditLogs);

module.exports = router;
