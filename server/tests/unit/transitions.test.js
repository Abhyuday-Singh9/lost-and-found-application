const test = require('node:test');
const assert = require('node:assert/strict');
const { canTransition, TRANSITIONS } = require('../../src/services/itemTransitions');

test('legal transitions from section 6.1', () => {
  for (const [from, to] of [['draft', 'active'], ['active', 'claim_pending'], ['claim_pending', 'verified'],
    ['claim_pending', 'active'], ['verified', 'handover_pending'], ['handover_pending', 'returned'],
    ['returned', 'closed'], ['active', 'expired'], ['active', 'removed']]) {
    assert.ok(canTransition(from, to), `${from} -> ${to}`);
  }
});

test('illegal transitions are rejected', () => {
  for (const [from, to] of [['active', 'returned'], ['returned', 'active'], ['expired', 'active'],
    ['removed', 'active'], ['closed', 'active'], ['active', 'verified'], ['active', 'active']]) {
    assert.ok(!canTransition(from, to), `${from} -> ${to}`);
  }
});

test('removed is terminal and every status is reachable-defined', () => {
  assert.deepEqual(TRANSITIONS.removed, []);
  for (const t of Object.values(TRANSITIONS).flat()) assert.ok(t in TRANSITIONS);
});
