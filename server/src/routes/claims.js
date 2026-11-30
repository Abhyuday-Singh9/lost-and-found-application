const router = require('express').Router();
const handler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAuth, requireVerifiedEmail } = require('../middleware/auth');
const rl = require('../middleware/rateLimit');
const v = require('../validators/claims');
const c = require('../controllers/claimsController');
const vc = require('../validators/chat');
const chat = require('../controllers/chatController');
const vh = require('../validators/handover');
const handover = require('../controllers/handoverController');

// Fixed path BEFORE '/:id'.
router.get('/mine', requireAuth, handler(c.mine));
router.get('/:id', requireAuth, validate({ params: v.idParams }), handler(c.detail));

const act = [requireAuth, requireVerifiedEmail, rl.claimActionLimiter];
router.post('/:id/review', ...act, validate({ params: v.idParams, body: v.reviewBody }), handler(c.review));
router.post('/:id/open-chat', ...act, validate({ params: v.idParams }), handler(c.openChat));
router.post('/:id/approve', ...act, validate({ params: v.idParams }), handler(c.approve));
router.post('/:id/reject', ...act, validate({ params: v.idParams, body: v.rejectBody }), handler(c.reject));
router.post('/:id/cancel', ...act, validate({ params: v.idParams }), handler(c.cancel));

// Chat (Phase 6). Reading needs only a login; writing also needs a verified email.
router.get('/:id/messages', requireAuth, validate({ params: v.idParams, query: vc.messagesQuery }), handler(chat.list));
router.post('/:id/messages', requireAuth, requireVerifiedEmail, validate({ params: v.idParams, body: vc.sendBody }), handler(chat.send));
router.post('/:id/messages/read', requireAuth, requireVerifiedEmail, validate({ params: v.idParams, body: vc.readBody }), handler(chat.read));

// Handover (Phase 7). Reads need only a login (non-parties get 404 from the service); changes need a verified email.
router.get('/:id/handover', requireAuth, validate({ params: v.idParams }), handler(handover.view));
router.get('/:id/handover/code', requireAuth, validate({ params: v.idParams }), handler(handover.code));
router.post('/:id/handover', ...act, validate({ params: v.idParams, body: vh.setupBody }), handler(handover.setup));
router.post('/:id/handover/reissue', ...act, validate({ params: v.idParams, body: vh.reissueBody }), handler(handover.reissue));
router.post(
  '/:id/handover/verify',
  requireAuth,
  requireVerifiedEmail,
  rl.handoverVerifyLimiter,
  validate({ params: v.idParams, body: vh.verifyBody }),
  handler(handover.verify),
);
router.post('/:id/handover/confirm', ...act, validate({ params: v.idParams, body: vh.confirmBody }), handler(handover.confirm));

module.exports = router;
