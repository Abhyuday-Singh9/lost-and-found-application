// Pure data + predicate for the claim state machine (guide section 6.2). No DB, no env.
//
//  submitted ──► auto_failed            (objective score too low; claimant may retry as a NEW claim)
//  submitted ──► under_review           (finder must look at it)
//  under_review ──► chat_open | rejected
//  chat_open ──► approved | rejected
//  approved ──► handover_pending ──► completed        (Phase 7)
//  any non-final ──► cancelled (claimant) | expired (jobs) | disputed (moderator, Phase 9)
const TRANSITIONS = {
  submitted: ['auto_failed', 'under_review'],
  auto_failed: [],
  under_review: ['chat_open', 'rejected', 'cancelled', 'expired', 'disputed'],
  chat_open: ['approved', 'rejected', 'cancelled', 'expired', 'disputed'],
  approved: ['handover_pending', 'cancelled', 'expired', 'disputed'],
  handover_pending: ['completed', 'cancelled', 'expired', 'disputed'],
  completed: [],
  rejected: [],
  cancelled: [],
  expired: [],
  disputed: [],
};

const FINAL = Object.keys(TRANSITIONS).filter((s) => TRANSITIONS[s].length === 0);

function canTransitionClaim(from, to) {
  if (from === null) return to === 'submitted'; // creation
  return (TRANSITIONS[from] || []).includes(to);
}

module.exports = { TRANSITIONS, FINAL, canTransitionClaim };
