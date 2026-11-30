const router = require('express').Router();
const handler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const rl = require('../middleware/rateLimit');
const v = require('../validators/matches');
const c = require('../controllers/matchesController');

router.use(requireAuth);
// Fixed paths BEFORE '/:id'.
router.get('/mine', handler(c.mine));
router.post('/:id/viewed', rl.claimActionLimiter, validate({ params: v.idParams }), handler(c.viewed));
router.post('/:id/dismiss', rl.claimActionLimiter, validate({ params: v.idParams }), handler(c.dismiss));

module.exports = router;
