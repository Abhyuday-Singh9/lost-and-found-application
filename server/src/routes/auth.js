const router = require('express').Router();
const handler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { requireCaptcha } = require('../middleware/captcha');
const rl = require('../middleware/rateLimit');
const v = require('../validators/auth');
const c = require('../controllers/authController');

router.post('/register', rl.signupLimiter, validate({ body: v.register }), requireCaptcha, handler(c.register));
router.post('/login', rl.loginLimiter, validate({ body: v.login }), handler(c.login));
router.post('/refresh', rl.refreshLimiter, handler(c.refresh));
router.post('/logout', handler(c.logout));
router.get('/me', requireAuth, handler(c.me));

router.post('/verify-email', rl.emailTokenLimiter, validate({ body: v.token }), handler(c.verifyEmail));
router.post('/resend-verification', requireAuth, rl.emailTokenLimiter, handler(c.resendVerification));
router.post('/forgot-password', rl.passwordResetLimiter, validate({ body: v.forgot }), handler(c.forgotPassword));
router.post('/reset-password', rl.passwordResetLimiter, validate({ body: v.reset }), handler(c.resetPassword));

module.exports = router;
