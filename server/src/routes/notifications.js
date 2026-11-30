const router = require('express').Router();
const handler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const v = require('../validators/chat');
const c = require('../controllers/notificationsController');

router.use(requireAuth);
// Fixed paths BEFORE '/:id'.
router.get('/', validate({ query: v.notificationsQuery }), handler(c.list));
router.get('/preferences', handler(c.getPrefs));
router.put('/preferences', validate({ body: v.preferences }), handler(c.putPrefs));
router.post('/read-all', handler(c.readAll));
router.post('/:id/read', validate({ params: v.notificationParams }), handler(c.read));

module.exports = router;
