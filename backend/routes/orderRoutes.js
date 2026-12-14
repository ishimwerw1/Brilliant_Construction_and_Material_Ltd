const router = require('express').Router();
const c = require('../controllers/orderController');
const { protect, authorize } = require('../middleware/auth');

router.use(protect);
router.get('/', authorize('orders.read'), c.list);
router.get('/reports', authorize('orders.read', 'reports.read'), c.report);
router.get('/stats', authorize('orders.read'), c.stats);
router.post('/', authorize('orders.create'), c.create);
router.post('/:id/pay', authorize('orders.pay', 'sales.create', 'payments.create'), c.pay);
router.put('/:id/status', authorize('orders.update'), c.updateStatus);
router.put('/:id', authorize('orders.update'), c.update);
router.post('/:id/fulfill', authorize('sales.create', 'orders.pay'), c.convertToSale);
router.put('/:id/cancel', authorize('orders.cancel'), c.cancel);
router.get('/:id', authorize('orders.read'), c.getOne);
router.delete('/:id', authorize('orders.delete', 'orders.cancel'), c.remove);

module.exports = router;
