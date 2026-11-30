const router = require('express').Router();
const handler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAuth, optionalAuth, requireVerifiedEmail } = require('../middleware/auth');
const { requireCaptcha } = require('../middleware/captcha');
const rl = require('../middleware/rateLimit');
const { uploadSingleImage } = require('../middleware/upload');
const v = require('../validators/items');
const c = require('../controllers/itemsController');
const cv = require('../validators/claims');
const cc = require('../controllers/claimsController');
const mc = require('../controllers/matchesController');

// Public (anonymous allowed). Fixed paths are declared BEFORE '/:id'.
router.get('/', rl.searchLimiter, optionalAuth, validate({ query: v.searchQuery }), handler(c.search));
router.get('/map', rl.searchLimiter, optionalAuth, validate({ query: v.mapQuery }), handler(c.map));

// Authenticated
router.get('/mine', requireAuth, handler(c.mine));
router.post(
  '/',
  requireAuth,
  requireVerifiedEmail,
  rl.createItemLimiter,
  validate({ body: v.createItem }),
  handler(c.create),
);

router.get('/:id', optionalAuth, validate({ params: v.idParams }), handler(c.detail));
router.post(
  '/:id/images',
  requireAuth,
  requireVerifiedEmail,
  rl.uploadLimiter,
  uploadSingleImage,
  validate({ params: v.idParams, body: v.imageBody }),
  handler(c.uploadImage),
);
router.get('/:id/images/:imageId/private', requireAuth, validate({ params: v.imageParams }), handler(c.privateImage));
// Claims on a found item (Phase 5)
router.get('/:id/claim-form', requireAuth, requireVerifiedEmail, validate({ params: cv.idParams }), handler(cc.form));
router.post(
  '/:id/claims',
  requireAuth,
  requireVerifiedEmail,
  rl.claimSubmitLimiter,
  validate({ params: cv.idParams, body: cv.submitClaim }),
  requireCaptcha,
  handler(cc.submit),
);
router.get('/:id/claims', requireAuth, validate({ params: cv.idParams }), handler(cc.forItem));

// Status timeline (Phase 7): the owner, or a claimant with a live claim. Everyone else gets 404.
router.get('/:id/timeline', requireAuth, validate({ params: v.idParams }), handler(c.timeline));

// Possible matches for one of MY lost reports (Phase 8): owner only, everyone else gets 404.
router.get('/:id/matches', requireAuth, validate({ params: v.idParams }), handler(mc.forItem));

router.get('/:id/owner-view', requireAuth, validate({ params: v.idParams }), handler(c.ownerView));
router.patch('/:id', requireAuth, requireVerifiedEmail, rl.createItemLimiter, validate({ params: v.idParams, body: v.updateItem }), handler(c.update));
router.delete('/:id', requireAuth, validate({ params: v.idParams }), handler(c.withdraw));
router.post('/:id/close', requireAuth, validate({ params: v.idParams }), handler(c.close));

module.exports = router;
