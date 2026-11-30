// Guide section 8 "USERS" paths. Thin aliases over the existing handlers (same auth, same serializers), so there is
// exactly one implementation of each. Account edit/deletion (PATCH/DELETE /me) belongs to Phase 9/10 (legal + hardening).
const router = require('express').Router();
const handler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const auth = require('../controllers/authController');
const items = require('../controllers/itemsController');
const claims = require('../controllers/claimsController');
const notifications = require('../controllers/notificationsController');
const vc = require('../validators/chat');
const meValidator = require('../validators/me');
const meController = require('../controllers/meController');
const rl = require('../middleware/rateLimit');

router.use(requireAuth);
router.get('/', handler(auth.me));
router.get('/items', handler(items.mine));
router.get('/claims', handler(claims.mine));
router.get('/notifications', validate({ query: vc.notificationsQuery }), handler(notifications.list));
router.delete('/', rl.accountDeleteLimiter, validate({ body: meValidator.deleteAccount }), handler(meController.deleteAccount));

module.exports = router;
