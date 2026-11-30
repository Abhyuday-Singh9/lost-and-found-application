const test = require('node:test');
const assert = require('node:assert/strict');
const { SlidingWindow } = require('../../src/utils/slidingWindow');

test('allows `limit` hits per window then blocks, per key, and recovers', () => {
  const w = new SlidingWindow({ limit: 3, windowMs: 1000 });
  const t0 = 10_000;
  assert.ok(w.hit('a', t0).ok && w.hit('a', t0 + 1).ok && w.hit('a', t0 + 2).ok);
  const blocked = w.hit('a', t0 + 3);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterMs > 0 && blocked.retryAfterMs <= 1000);
  assert.ok(w.hit('b', t0 + 3).ok, 'other keys are independent');
  assert.ok(w.hit('a', t0 + 1001).ok, 'window slides');
});
