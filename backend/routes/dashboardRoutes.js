const router = require('express').Router();
const c = require('../controllers/dashboardController');
const { protect, authorize } = require('../middleware/auth');

router.use(protect, authorize('dashboard.read'));
router.get('/overview', c.overview);

// Cheap version token used by clients to detect data changes made by other
// users without polling every business endpoint.
router.get('/data-version', c.dataVersion);

module.exports = router;
