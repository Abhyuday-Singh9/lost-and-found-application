// ALLOWLIST view of a match for the owner of the LOST item. The found item arrives already allowlisted (publicItem).
// Deliberately absent: the numeric score and per-signal weights (they would turn the suggestions into an oracle for
// tuning a fake report), the found item's owner id, exact coordinates, private photos, verification questions.
const { confidenceOf } = require('../services/matchingRules');

const parseJson = (v) => (v && typeof v === 'string' ? JSON.parse(v) : v || null);

function matchView(row, { foundItem, claim = null, lostItem = null }) {
  const breakdown = parseJson(row.breakdown_json) || {};
  return {
    id: Number(row.id),
    confidence: confidenceOf(Number(row.score)),
    reasons: Array.isArray(breakdown.reasons) ? breakdown.reasons : ['category'],
    distance_km: breakdown.distance_km ?? null,
    is_new: row.status === 'suggested',
    created_at: row.created_at,
    found_item: foundItem,
    my_claim: claim ? { id: claim.id, status: claim.status } : null,
    ...(lostItem ? { lost_item: { id: lostItem.id, title: lostItem.title } } : {}),
  };
}

module.exports = { matchView };
