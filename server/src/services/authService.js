const argon2 = require('argon2');
const jwt = require('jsonwebtoken');
const { v4: uuid } = require('uuid');
const { db } = require('../db/knex');
const { env } = require('../config/env');
const C = require('../config/constants');
const users = require('../repositories/usersRepository');
const tokens = require('../repositories/tokensRepository');
const mail = require('./mailService');
const { sha256, randomToken } = require('../utils/crypto');
const { generateAlias } = require('../utils/alias');
const { AppError, unauthorized, forbidden, conflict, badRequest } = require('../utils/errors');

const ARGON = { type: argon2.argon2id };
const DAY = 24 * 3600 * 1000;
const hours = (h) => new Date(Date.now() + h * 3600 * 1000);
let dummyHashPromise = null; // equalises timing when the email does not exist
const dummyHash = () => (dummyHashPromise ||= argon2.hash('not-a-real-password', ARGON));

function signAccessToken(user) {
  return jwt.sign({ sub: user.id }, env.JWT_SECRET, { expiresIn: C.ACCESS_TOKEN_TTL, algorithm: 'HS256' });
}

async function issueEmailToken(trx, userId, type, ttlHours) {
  const token = randomToken(32);
  await tokens.createEmailToken(trx, {
    id: uuid(),
    user_id: userId,
    type,
    token_hash: sha256(token),
    expires_at: hours(ttlHours),
  });
  return token;
}

async function register({ email, password, full_name }) {
  if (await users.findByEmail(email)) throw conflict('An account with this email already exists.', 'EMAIL_TAKEN');
  const password_hash = await argon2.hash(password, ARGON);
  const id = uuid();

  let token;
  for (let attempt = 0; ; attempt++) {
    try {
      await db.transaction(async (trx) => {
        await trx('users').insert({ id, alias: generateAlias('Finder'), email, password_hash, full_name: full_name || null });
        token = await issueEmailToken(trx, id, 'verify', C.VERIFY_TOKEN_HOURS);
      });
      break;
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY' && /alias/.test(err.message) && attempt < 5) continue; // alias collision
      if (err.code === 'ER_DUP_ENTRY') throw conflict('An account with this email already exists.', 'EMAIL_TAKEN');
      throw err;
    }
  }
  await mail.sendVerification(email, token);
  return users.findById(id);
}

async function createSession(user, ctx, familyId = uuid()) {
  const refreshToken = randomToken(32);
  await tokens.insertRefresh(null, {
    user_id: user.id,
    token_hash: sha256(refreshToken),
    family_id: familyId,
    expires_at: new Date(Date.now() + C.REFRESH_TOKEN_DAYS * DAY),
    user_agent: (ctx.userAgent || '').slice(0, 255) || null,
    ip: ctx.ip || null,
  });
  return { accessToken: signAccessToken(user), refreshToken };
}

async function login({ email, password }, ctx) {
  const user = await users.findByEmail(email);
  const ok = await argon2.verify(user ? user.password_hash : await dummyHash(), password).catch(() => false);
  if (!user || !ok || user.status === 'deleted') throw unauthorized('Invalid email or password.', 'INVALID_CREDENTIALS');
  if (user.status !== 'active') throw forbidden('This account is suspended or banned.', 'ACCOUNT_RESTRICTED');
  const session = await createSession(user, ctx);
  return { user, ...session };
}

/** Rotation + reuse detection: presenting an already-used token revokes the whole family. */
async function refresh(oldToken, ctx) {
  const hash = sha256(oldToken);
  const result = await db.transaction(async (trx) => {
    const row = await tokens.findRefreshForUpdate(trx, hash);
    if (!row) return { error: unauthorized('Invalid refresh token.', 'REFRESH_INVALID') };
    if (row.revoked_at) {
      await tokens.revokeFamily(trx, row.family_id);
      return { error: unauthorized('Refresh token reuse detected. Please sign in again.', 'REFRESH_REUSED'), committed: true };
    }
    if (new Date(row.expires_at) < new Date()) return { error: unauthorized('Refresh token expired.', 'REFRESH_EXPIRED') };
    await tokens.revokeRefresh(trx, row.id);
    return { row };
  });
  if (result.error) throw result.error; // thrown AFTER commit so the family revocation persists

  const user = await users.findById(result.row.user_id);
  if (!user || user.status !== 'active') throw forbidden('This account is not active.', 'ACCOUNT_RESTRICTED');
  const session = await createSession(user, ctx, result.row.family_id);
  return { user, ...session };
}

async function logout(refreshToken) {
  if (!refreshToken) return;
  const row = await tokens.findRefreshByHash(sha256(refreshToken));
  if (row) await tokens.revokeFamily(null, row.family_id);
}

async function verifyEmail(token) {
  await db.transaction(async (trx) => {
    const row = await tokens.findEmailToken(trx, sha256(token), 'verify');
    if (!row || new Date(row.expires_at) < new Date()) {
      throw new AppError(400, 'TOKEN_INVALID', 'This link is invalid or has expired.');
    }
    await tokens.markEmailTokenUsed(trx, row.id);
    await users.markEmailVerified(trx, row.user_id);
  });
}

async function resendVerification(userId) {
  const user = await users.findById(userId);
  if (user.email_verified_at) throw badRequest('Email is already verified.', 'ALREADY_VERIFIED');
  const token = await db.transaction((trx) => issueEmailToken(trx, userId, 'verify', C.VERIFY_TOKEN_HOURS));
  await mail.sendVerification(user.email, token);
}

// Always succeeds from the caller's point of view (no account enumeration).
async function forgotPassword(email) {
  const user = await users.findByEmail(email);
  if (!user || user.status === 'deleted') return;
  const token = await db.transaction((trx) => issueEmailToken(trx, user.id, 'reset', C.RESET_TOKEN_HOURS));
  await mail.sendPasswordReset(user.email, token);
}

async function resetPassword({ token, password }) {
  const hash = await argon2.hash(password, ARGON);
  await db.transaction(async (trx) => {
    const row = await tokens.findEmailToken(trx, sha256(token), 'reset');
    if (!row || new Date(row.expires_at) < new Date()) {
      throw new AppError(400, 'TOKEN_INVALID', 'This link is invalid or has expired.');
    }
    await tokens.markEmailTokenUsed(trx, row.id);
    await users.updatePassword(trx, row.user_id, hash);
    await tokens.revokeAllForUser(trx, row.user_id); // sign out everywhere
  });
}

module.exports = { register, login, refresh, logout, verifyEmail, resendVerification, forgotPassword, resetPassword, signAccessToken };
