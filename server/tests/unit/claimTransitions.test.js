const test = require('node:test');
const assert = require('node:assert/strict');
const { TRANSITIONS, FINAL, canTransitionClaim } = require('../../src/services/claimTransitions');

test('legal claim transitions from guide 6.2', () => {
  assert.ok(canTransitionClaim(null, 'submitted'));
  assert.ok(canTransitionClaim('submitted', 'auto_failed'));
  assert.ok(canTransitionClaim('submitted', 'under_review'));
  assert.ok(canTransitionClaim('under_review', 'chat_open'));
  assert.ok(canTransitionClaim('under_review', 'rejected'));
  assert.ok(canTransitionClaim('chat_open', 'approved'));
  assert.ok(canTransitionClaim('chat_open', 'rejected'));
  assert.ok(canTransitionClaim('approved', 'handover_pending'));
  assert.ok(canTransitionClaim('handover_pending', 'completed'));
  for (const s of ['under_review', 'chat_open', 'approved', 'handover_pending']) {
    for (const to of ['cancelled', 'expired', 'disputed']) assert.ok(canTransitionClaim(s, to), `${s} -> ${to}`);
  }
});

test('illegal claim transitions are rejected (cross-questioning is mandatory before approval)', () => {
  assert.ok(!canTransitionClaim('under_review', 'approved'));
  assert.ok(!canTransitionClaim('submitted', 'approved'));
  assert.ok(!canTransitionClaim('auto_failed', 'under_review'));
  assert.ok(!canTransitionClaim('rejected', 'approved'));
  assert.ok(!canTransitionClaim('completed', 'cancelled'));
  assert.ok(!canTransitionClaim(null, 'approved'));
});

test('final states have no exits and every target is a known state', () => {
  for (const s of ['auto_failed', 'completed', 'rejected', 'cancelled', 'expired', 'disputed']) assert.ok(FINAL.includes(s));
  for (const targets of Object.values(TRANSITIONS)) for (const t of targets) assert.ok(t in TRANSITIONS, t);
});
