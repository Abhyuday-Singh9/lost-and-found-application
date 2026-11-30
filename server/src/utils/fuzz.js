const crypto = require('node:crypto');

const M_PER_DEG_LAT = 111320;

function randomUnit() {
  return crypto.randomInt(0, 2 ** 31) / 2 ** 31;
}

/**
 * Returns a point uniformly distributed inside a disc of `radiusM` metres around (lat, lng).
 * Call ONCE per item and persist the result; re-randomising per request would let an attacker
 * average the responses and recover the exact location.
 */
function fuzzLocation(lat, lng, radiusM = 300, rand = randomUnit) {
  const r = radiusM * Math.sqrt(rand());
  const theta = 2 * Math.PI * rand();
  const dLat = (r * Math.cos(theta)) / M_PER_DEG_LAT;
  const cosLat = Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
  const dLng = (r * Math.sin(theta)) / (M_PER_DEG_LAT * cosLat);
  const clamp = (v, lim) => Math.min(lim, Math.max(-lim, v));
  return {
    lat: Number(clamp(lat + dLat, 90).toFixed(6)),
    lng: Number(clamp(lng + dLng, 180).toFixed(6)),
  };
}

function haversineM(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lng2 - lng1) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

module.exports = { fuzzLocation, haversineM };
