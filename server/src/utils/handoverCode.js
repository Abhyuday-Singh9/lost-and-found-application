const crypto = require('node:crypto');
const C = require('../config/constants');

// The 6-digit handover code is never stored. It is derived on demand from (server key, claim id, random per-issue
// nonce), and only a KEYED hash of it is kept for verification. A database dump alone therefore reveals nothing
// (an unkeyed hash of a 6-digit number could be brute-forced in milliseconds), and the claimant can still be shown
// the code again after a page reload. Two labels keep the two uses of the key independent.
const keyFromEnv = () => require('../config/env').env.ENCRYPTION_KEY;
const mac = (label, claimId, value, keyHex) =>
  crypto.createHmac('sha256', Buffer.from(keyHex, 'hex')).update(`${label}|${claimId}|${value}`).digest();

const newNonce = () => crypto.randomBytes(16).toString('hex'); // 32 hex chars

/** Deterministic code for (claim, nonce). 48 bits reduced mod 10^digits: the modulo bias is ~1e-8, i.e. none. */
function deriveCode(claimId, nonce, keyHex = keyFromEnv(), digits = C.HANDOVER_CODE_DIGITS) {
  const n = mac('handover-code', claimId, nonce, keyHex).readUIntBE(0, 6);
  return String(n % 10 ** digits).padStart(digits, '0');
}

/** What is stored in handovers.code_hash (64 hex chars). */
const hashCode = (claimId, code, keyHex = keyFromEnv()) => mac('handover-verify', claimId, code, keyHex).toString('hex');

function safeEqualHex(a, b) {
  const x = Buffer.from(String(a), 'hex');
  const y = Buffer.from(String(b), 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/** "123 456" / "123-456" / "123456" -> "123456"; anything else -> null. */
function normalizeCode(input, digits = C.HANDOVER_CODE_DIGITS) {
  const s = String(input ?? '').replace(/[\s-]/g, '');
  return new RegExp(`^[0-9]{${digits}}$`).test(s) ? s : null;
}

module.exports = { newNonce, deriveCode, hashCode, safeEqualHex, normalizeCode };
