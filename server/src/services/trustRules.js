// Pure trust-score rules (no DB): unit-tested on their own. See trustService.js for the part that writes.
const C = require('../config/constants');

const clamp = (v) => Math.min(C.TRUST_MAX, Math.max(C.TRUST_MIN, v));
const ratingDelta = (rating) => C.TRUST_RATING_DELTA[rating] ?? 0;

module.exports = { clamp, ratingDelta };
