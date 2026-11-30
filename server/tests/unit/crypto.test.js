const test = require('node:test');
const assert = require('node:assert/strict');
const { encrypt, decrypt, normalizeAnswer, sha256 } = require('../../src/utils/crypto');

const KEY = '0123456789abcdef'.repeat(4);

test('encrypt/decrypt round-trip, unique IV, ciphertext hides plaintext', () => {
  const a = encrypt('blue mountains', KEY);
  const b = encrypt('blue mountains', KEY);
  assert.notDeepEqual(a, b);
  assert.ok(!a.toString('utf8').includes('blue'));
  assert.equal(decrypt(a, KEY), 'blue mountains');
});

test('tampering is detected (GCM auth tag)', () => {
  const a = encrypt('secret', KEY);
  a[a.length - 1] ^= 1;
  assert.throws(() => decrypt(a, KEY));
});

test('wrong key fails', () => {
  assert.throws(() => decrypt(encrypt('x', KEY), 'ab'.repeat(32)));
});

test('normalizeAnswer + sha256', () => {
  assert.equal(normalizeAnswer('  Blue,  Mountains! '), 'blue mountains');
  assert.equal(sha256('a').length, 64);
});

test('hmacAnswer: keyed, normalised, bound to the question', () => {
  const { hmacAnswer } = require('../../src/utils/crypto');
  const h = hmacAnswer('q1', 'Blue  Mountains!', KEY);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, hmacAnswer('q1', 'blue mountains', KEY));
  assert.notEqual(h, hmacAnswer('q2', 'blue mountains', KEY));
  assert.notEqual(h, hmacAnswer('q1', 'blue mountains', 'ab'.repeat(32)));
});
