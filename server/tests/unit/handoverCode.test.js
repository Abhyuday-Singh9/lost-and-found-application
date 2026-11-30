const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { newNonce, deriveCode, hashCode, safeEqualHex, normalizeCode } = require('../../src/utils/handoverCode');

const KEY = '0123456789abcdef'.repeat(4);
const OTHER_KEY = 'fedcba9876543210'.repeat(4);
const CLAIM = '3f2b8c1e-9d4a-4c7b-8a55-0e1d2c3b4a59';

test('the code is 6 digits, deterministic for (claim, nonce), and keeps leading zeros', () => {
  const nonce = newNonce();
  assert.match(nonce, /^[0-9a-f]{32}$/);
  const code = deriveCode(CLAIM, nonce, KEY);
  assert.match(code, /^[0-9]{6}$/);
  assert.equal(deriveCode(CLAIM, nonce, KEY), code);
  let sawLeadingZero = false;
  for (let i = 0; i < 2000 && !sawLeadingZero; i++) sawLeadingZero = deriveCode(CLAIM, newNonce(), KEY).startsWith('0');
  assert.ok(sawLeadingZero, 'codes such as 004217 must be possible and stay 6 characters');
});

test('different nonce, claim or key gives a different code', () => {
  const nonce = newNonce();
  const base = deriveCode(CLAIM, nonce, KEY);
  const variants = [deriveCode(CLAIM, newNonce(), KEY), deriveCode('another-claim', nonce, KEY), deriveCode(CLAIM, nonce, OTHER_KEY)];
  // each may collide with probability 1e-6; three in a row all colliding would not go unnoticed
  assert.ok(variants.some((v) => v !== base));
  assert.notEqual(deriveCode(CLAIM, nonce, OTHER_KEY), base, 'the server key is part of the derivation');
});

test('codes are spread evenly (no digit/bucket is badly over-represented)', () => {
  const buckets = new Array(10).fill(0);
  const N = 5000;
  for (let i = 0; i < N; i++) buckets[Number(deriveCode(CLAIM, newNonce(), KEY)[0])] += 1;
  for (const c of buckets) assert.ok(c > N / 10 * 0.8 && c < N / 10 * 1.2, `first-digit buckets: ${buckets}`);
});

test('the stored hash is keyed, 64 hex chars, and is NOT a plain hash of the code', () => {
  const code = '482915';
  const h = hashCode(CLAIM, code, KEY);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.notEqual(h, crypto.createHash('sha256').update(code).digest('hex'));
  assert.notEqual(h, crypto.createHash('sha256').update(`${CLAIM}|${code}`).digest('hex'));
  assert.notEqual(hashCode(CLAIM, code, OTHER_KEY), h, 'without the server key the hash cannot be recomputed');
  assert.notEqual(hashCode('another-claim', code, KEY), h, 'bound to the claim');
  assert.notEqual(hashCode(CLAIM, '482916', KEY), h);
});

test('the code derivation and the stored hash use independent labels', () => {
  // If both used the same MAC input, the hash would reveal the code.
  const nonce = newNonce();
  const code = deriveCode(CLAIM, nonce, KEY);
  assert.notEqual(hashCode(CLAIM, code, KEY), crypto.createHmac('sha256', Buffer.from(KEY, 'hex')).update(`handover-code|${CLAIM}|${nonce}`).digest('hex'));
});

test('safeEqualHex compares hashes; rejects different lengths, empty and garbage', () => {
  const h = hashCode(CLAIM, '111111', KEY);
  assert.equal(safeEqualHex(h, h), true);
  assert.equal(safeEqualHex(h, hashCode(CLAIM, '111112', KEY)), false);
  assert.equal(safeEqualHex(h, h.slice(0, 62)), false);
  assert.equal(safeEqualHex('', ''), false);
  assert.equal(safeEqualHex(h, undefined), false);
});

test('normalizeCode accepts 6 digits with a space or hyphen, nothing else', () => {
  assert.equal(normalizeCode('123456'), '123456');
  assert.equal(normalizeCode(' 123 456 '), '123456');
  assert.equal(normalizeCode('123-456'), '123456');
  assert.equal(normalizeCode('000123'), '000123');
  for (const bad of ['12345', '1234567', '12345a', '', null, undefined, '１２３４５６', '123 45 6x']) assert.equal(normalizeCode(bad), null, String(bad));
});
