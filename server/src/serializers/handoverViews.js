// ALLOWLIST serializer for the handover. Never contains the code, its hash, the nonce or any user id.
// The meeting place is shown to the two parties only (the route 404s everyone else), and only while the handover is
// live or finished: once the claim is cancelled/expired the place is no longer disclosed.
const C = require('../config/constants');
const { handoverStatus } = require('../services/handoverCore');

const num = (v) => (v === null || v === undefined ? null : Number(v));

function handoverView(ho, { claimStatus, role, now = new Date() }) {
  if (!ho) return null;
  const status = handoverStatus({ handover: ho, claimStatus, now });
  const showPlace = status !== 'inactive';
  return {
    status,
    method: showPlace ? ho.method : null,
    meet_at: showPlace ? ho.meet_at : null,
    meet_location_text: showPlace ? ho.meet_location_text : null,
    meet_lat: showPlace ? num(ho.meet_lat) : null,
    meet_lng: showPlace ? num(ho.meet_lng) : null,
    code_expires_at: ho.code_expires_at,
    issued_at: ho.issued_at,
    max_attempts: C.HANDOVER_MAX_ATTEMPTS,
    attempts_left: Math.max(0, C.HANDOVER_MAX_ATTEMPTS - (Number(ho.attempts) || 0)),
    reissues_left: Math.max(0, C.HANDOVER_MAX_REISSUES - (Number(ho.reissue_count) || 0)),
    completed_at: ho.completed_at,
    claimant_confirmed: Boolean(ho.claimant_confirmed),
    finder_confirmed: Boolean(ho.finder_confirmed),
    rated: ho.claimant_rating !== null && ho.claimant_rating !== undefined,
    ...(role === 'claimant' ? { my_rating: ho.claimant_rating ?? null } : {}),
  };
}

module.exports = { handoverView };
