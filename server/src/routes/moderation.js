const router = require('express').Router();
const handler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAuth, requireRole } = require('../middleware/auth');
const rl = require('../middleware/rateLimit');
const moderation = require('../controllers/moderationController');
const v = require('../validators/reports');

router.post('/reports', requireAuth, rl.reportLimiter, validate({ body: v.create }), handler(moderation.create));
router.get('/moderation/reports', requireAuth, requireRole('moderator', 'admin'), validate({ query: v.list }), handler(moderation.list));
router.patch(
  '/moderation/reports/:id',
  requireAuth,
  requireRole('moderator', 'admin'),
  validate({ params: v.reportId, body: v.update }),
  handler(moderation.update),
);
router.post(
  '/moderation/items/:id/remove',
  requireAuth,
  requireRole('moderator', 'admin'),
  validate({ params: v.itemId }),
  handler(moderation.removeItem),
);

module.exports = router;
