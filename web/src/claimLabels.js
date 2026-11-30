// What each claim status means to the person looking at it.
export const CLAIMANT_STATUS = {
  submitted: 'Submitting…',
  auto_failed: 'Not verified',
  under_review: 'Under review',
  chat_open: 'Follow-up questions',
  approved: 'Approved',
  rejected: 'Declined',
  cancelled: 'Withdrawn',
  expired: 'Expired',
  handover_pending: 'Handover',
  completed: 'Returned',
  disputed: 'In dispute',
};

export const FINDER_STATUS = {
  under_review: 'Needs your review',
  chat_open: 'Cross-questioning',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Withdrawn by claimant',
  expired: 'Expired',
  handover_pending: 'Handover',
  completed: 'Returned',
  disputed: 'In dispute',
};

export const REJECT_REASONS = [
  ['answers_incorrect', 'Their answers were incorrect'],
  ['cannot_describe_item', 'They could not describe the item'],
  ['suspicious_behavior', 'Suspicious behaviour'],
  ['item_already_returned', 'The item was already returned'],
  ['other', 'Another reason'],
];

export const reasonLabel = (code) =>
  ({
    ...Object.fromEntries(REJECT_REASONS),
    item_claimed_by_other: 'The item was handed to another claimant',
    cancelled_by_claimant: 'Withdrawn by you',
    expired_no_activity: 'Expired because nobody responded in time',
    approved: 'Approved',
    handover_completed: 'Handed over',
    handover_expired: 'The handover did not happen in time',
    handover_not_scheduled: 'No handover was arranged in time',
  })[code] || code;

export const HANDOVER_METHODS = [
  ['police_station', 'At a police station (safest)'],
  ['meet_public_place', 'In a busy public place (mall, café, market)'],
  ['custody_point', 'At a custody / lost-property point'],
];
export const methodLabel = (code) => Object.fromEntries(HANDOVER_METHODS)[code] || code;

// Phase 8: possible matches. The server sends a confidence band and generic reason codes, never a number.
export const CONFIDENCE = {
  high: 'Strong match',
  medium: 'Possible match',
  low: 'Weak match',
};
export const MATCH_REASONS = {
  category: 'Same category',
  nearby: 'Found close to where you lost it',
  time: 'Found soon after you lost it',
  description: 'Similar description',
  color: 'Same colour',
  brand: 'Same brand',
  photo: 'Photo looks alike',
};
