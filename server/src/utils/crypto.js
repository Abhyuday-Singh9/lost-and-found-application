const crypto = require('node:crypto');

// AES-256-GCM. Stored layout: iv(12) | authTag(16) | ciphertext
const keyFromEnv = () => require('../config/env').env.ENCRYPTION_KEY;

function encrypt(plain, keyHex = keyFromEnv()) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]);
}

function decrypt(buf, keyHex = keyFromEnv()) {
  if (!buf) return null;
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    Buffer.from(keyHex, 'hex'),
    data.subarray(0, 12),
  );
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');

// Normalised comparison used by claim scoring (Phase 5) and choice validation.
function normalizeAnswer(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Keyed fingerprint of a claimant's answer. Lets us detect "same answers from several accounts"
// without keeping the plaintext comparable in the database.
function hmacAnswer(questionId, answer, keyHex = keyFromEnv()) {
  return crypto
    .createHmac('sha256', Buffer.from(keyHex, 'hex'))
    .update(`${questionId}:${normalizeAnswer(answer)}`)
    .digest('hex');
}

module.exports = { encrypt, decrypt, sha256, randomToken, normalizeAnswer, hmacAnswer };
