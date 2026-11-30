// Pure data + predicate for the item state machine (section 6.1). No DB, no env.
const TRANSITIONS = {
  draft: ['active', 'removed'],
  active: ['claim_pending', 'expired', 'closed', 'removed'],
  claim_pending: ['verified', 'active', 'expired', 'removed'],
  verified: ['handover_pending', 'active', 'removed'],
  handover_pending: ['returned', 'active', 'removed'],
  returned: ['closed', 'removed'],
  closed: ['removed'],
  expired: ['removed'],
  removed: [],
};

function canTransition(from, to) {
  if (from === null) return to === 'active' || to === 'draft'; // creation
  return (TRANSITIONS[from] || []).includes(to);
}

module.exports = { TRANSITIONS, canTransition };
