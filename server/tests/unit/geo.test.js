const test = require('node:test');
const assert = require('node:assert/strict');
const { bboxForRadius } = require('../../src/services/geo');
const { haversineM } = require('../../src/utils/fuzz');

test('bbox contains every point within the radius', () => {
  const lat = 24.8, lng = 93.9, r = 10;
  const b = bboxForRadius(lat, lng, r);
  for (let a = 0; a < 360; a += 15) {
    const dLat = (r * 0.99 * Math.cos((a * Math.PI) / 180)) / 111.32;
    const dLng = (r * 0.99 * Math.sin((a * Math.PI) / 180)) / (111.32 * Math.cos((lat * Math.PI) / 180));
    assert.ok(lat + dLat >= b.minLat && lat + dLat <= b.maxLat);
    assert.ok(lng + dLng >= b.minLng && lng + dLng <= b.maxLng);
  }
  assert.ok(haversineM(lat, lng, b.maxLat, lng) / 1000 < r * 1.01);
  assert.equal(b.crossesAntimeridian, false);
});

test('flags antimeridian crossing', () => {
  assert.equal(bboxForRadius(0, 179.9, 50).crossesAntimeridian, true);
});
