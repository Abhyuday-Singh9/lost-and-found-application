const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/config/constants');
const { clamp, ratingDelta } = require('../../src/services/trustRules');

test('trust score stays inside 0..100', () => {
  assert.equal(clamp(150), C.TRUST_MAX);
  assert.equal(clamp(-20), C.TRUST_MIN);
  assert.equal(clamp(50), 50);
});

test('ratings move the finder score in the expected direction and size', () => {
  assert.ok(ratingDelta(5) > ratingDelta(4) && ratingDelta(4) > 0);
  assert.equal(ratingDelta(3), 0);
  assert.ok(ratingDelta(2) < 0 && ratingDelta(1) < ratingDelta(2));
  assert.equal(ratingDelta(9), 0, 'unknown rating changes nothing');
});

test('a completed handover is worth more to the finder than to the claimant', () => {
  assert.ok(C.TRUST_FINDER_COMPLETED > C.TRUST_CLAIMANT_COMPLETED && C.TRUST_CLAIMANT_COMPLETED > 0);
});
