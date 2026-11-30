const test = require('node:test');
const assert = require('node:assert/strict');
const { fuzzLocation, haversineM } = require('../../src/utils/fuzz');

test('fuzzed point is within the radius but (almost always) not the exact point', () => {
  let moved = 0;
  for (let i = 0; i < 2000; i++) {
    const lat = 24.817, lng = 93.9368;
    const f = fuzzLocation(lat, lng, 300);
    const d = haversineM(lat, lng, f.lat, f.lng);
    assert.ok(d <= 301, `distance ${d} exceeds 300 m`);
    if (d > 5) moved++;
  }
  assert.ok(moved > 1900);
});

test('offset is roughly uniform over the disc (not clustered at the centre)', () => {
  let outer = 0;
  const n = 4000;
  for (let i = 0; i < n; i++) {
    const f = fuzzLocation(0, 0, 300);
    if (haversineM(0, 0, f.lat, f.lng) > 150) outer++;
  }
  // area outside r/2 is 75% of the disc
  assert.ok(outer / n > 0.68 && outer / n < 0.82, `outer ratio ${outer / n}`);
});

test('clamps near the poles', () => {
  const f = fuzzLocation(89.9999, 179.9999, 300);
  assert.ok(Math.abs(f.lat) <= 90 && Math.abs(f.lng) <= 180);
});
