// Trust score (guide 7.5): starts at 50, always clamped to [TRUST_MIN, TRUST_MAX]. Phase 7 handles the positive
// side (completed handovers, ratings); fraud rejections and reports arrive with moderation in Phase 9.
const usersRepo = require('../repositories/usersRepository');
const auditRepo = require('../repositories/auditRepository');

const { clamp, ratingDelta } = require('./trustRules');

/** Applies `delta` atomically inside `trx` and leaves an audit row (the score itself is never shown to others). */
async function adjust(trx, userId, delta, { reason, claimId = null }) {
  if (!delta) return;
  await usersRepo.adjustTrust(trx, userId, delta);
  await auditRepo.add(trx, { actor_id: null, action: 'trust.adjusted', entity: 'user', entity_id: userId, meta: { delta, reason, claim_id: claimId } });
}

module.exports = { clamp, ratingDelta, adjust };
