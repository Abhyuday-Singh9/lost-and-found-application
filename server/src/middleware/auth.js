const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const usersRepo = require('../repositories/usersRepository');
const { unauthorized, forbidden } = require('../utils/errors');

function bearer(req) {
  const h = req.headers.authorization;
  if (typeof h === 'string' && h.startsWith('Bearer ')) return h.slice(7).trim();
  return null; // access tokens are accepted ONLY via the Authorization header (no cookie => no CSRF)
}

/** Verifies an access token and re-reads the account (bans/role changes apply immediately). Used by REST and sockets. */
async function authenticateToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw unauthorized('Invalid or expired token.', 'TOKEN_INVALID');
  }
  const user = await usersRepo.findAuthById(payload.sub);
  if (!user || user.status === 'deleted') throw unauthorized('Account not found.', 'TOKEN_INVALID');
  if (user.status !== 'active') {
    throw forbidden('This account is suspended or banned.', 'ACCOUNT_RESTRICTED');
  }
  return { user, exp: payload.exp };
}

async function authenticate(req) {
  const token = bearer(req);
  if (!token) return null;
  return (await authenticateToken(token)).user;
}

async function requireAuth(req, _res, next) {
  try {
    const user = await authenticate(req);
    if (!user) throw unauthorized('Missing authentication token.');
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

// For public endpoints: anonymous is fine, but a presented-but-invalid token is still a 401 so
// the client knows to refresh.
async function optionalAuth(req, _res, next) {
  try {
    req.user = (await authenticate(req)) || null;
    next();
  } catch (err) {
    next(err);
  }
}

const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    return next();
  };

function requireVerifiedEmail(req, _res, next) {
  if (!req.user) return next(unauthorized());
  if (!req.user.email_verified_at) {
    return next(forbidden('Please verify your email first.', 'EMAIL_NOT_VERIFIED'));
  }
  return next();
}

module.exports = { authenticateToken, requireAuth, optionalAuth, requireRole, requireVerifiedEmail };
