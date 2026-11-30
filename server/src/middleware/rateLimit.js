const erl = require('express-rate-limit');
const { env } = require('../config/env');
const C = require('../config/constants');

const ipKey = erl.ipKeyGenerator || ((ip) => ip);
const passthrough = (_req, _res, next) => next();

function limiter({ windowMs, limit, key }) {
  if (!env.RATE_LIMIT_ENABLED) return passthrough;
  return erl.rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: key || ((req) => ipKey(req.ip)),
    handler: (_req, res) =>
      res
        .status(429)
        .json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } }),
  });
}

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

module.exports = {
  // login: 5/min per IP+email (guide 4.1)
  loginLimiter: limiter({
    windowMs: MIN,
    limit: 5,
    key: (req) => `${ipKey(req.ip)}|${String(req.body?.email || '').toLowerCase().slice(0, 255)}`,
  }),
  signupLimiter: limiter({ windowMs: HOUR, limit: 10 }),
  passwordResetLimiter: limiter({ windowMs: HOUR, limit: 5 }),
  emailTokenLimiter: limiter({ windowMs: HOUR, limit: 10 }),
  refreshLimiter: limiter({ windowMs: MIN, limit: 30 }),
  searchLimiter: limiter({ windowMs: MIN, limit: 120 }),
  createItemLimiter: limiter({ windowMs: HOUR, limit: 20, key: (req) => `u:${req.user.id}` }),
  claimSubmitLimiter: limiter({ windowMs: HOUR, limit: 10, key: (req) => `u:${req.user.id}` }),
  claimActionLimiter: limiter({ windowMs: HOUR, limit: 120, key: (req) => `u:${req.user.id}` }),
  reportLimiter: limiter({ windowMs: HOUR, limit: 10, key: (req) => `u:${req.user.id}` }),
  accountDeleteLimiter: limiter({ windowMs: HOUR, limit: 5, key: (req) => `u:${req.user.id}` }),
  // Code entry: on top of the 5-wrong-attempts lock, so a stolen session cannot hammer many claims.
  handoverVerifyLimiter: limiter({ windowMs: HOUR, limit: C.HANDOVER_VERIFY_PER_HOUR, key: (req) => `u:${req.user.id}` }),
  uploadLimiter: limiter({ windowMs: HOUR, limit: 60, key: (req) => `u:${req.user.id}` }),
};
