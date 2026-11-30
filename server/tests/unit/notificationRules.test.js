const test = require('node:test');
const assert = require('node:assert/strict');
const { forClaimEvent } = require('../../src/services/notificationRules');

const base = { claimId: 'c1', itemId: 'i1', finderId: 'F', claimantId: 'C' };

test('who gets told what', () => {
  const who = (type, extra = {}) => forClaimEvent({ ...base, type, ...extra }).notifications.map((n) => `${n.userId}:${n.type}`);
  assert.deepEqual(who('claim.submitted'), ['F:claim.new']);
  assert.deepEqual(who('claim.chat_opened'), ['C:claim.chat_opened']);
  assert.deepEqual(who('claim.approved'), ['C:claim.approved']);
  assert.deepEqual(who('claim.rejected'), ['C:claim.rejected']);
  assert.deepEqual(who('claim.cancelled'), ['F:claim.cancelled']);
  assert.deepEqual(who('claim.expired'), ['F:claim.expired', 'C:claim.expired']);
  assert.deepEqual(who('claim.auto_failed'), []);
  assert.deepEqual(who('item.bruteforce_suspected'), []);
});

test('rejection wording differs when another claim won, system line only where it makes sense', () => {
  const other = forClaimEvent({ ...base, type: 'claim.rejected', reason: 'item_claimed_by_other' });
  const plain = forClaimEvent({ ...base, type: 'claim.rejected', reason: 'answers_incorrect' });
  assert.notEqual(other.notifications[0].body, plain.notifications[0].body);
  assert.equal(forClaimEvent({ ...base, type: 'claim.submitted' }).system, null);
  assert.equal(forClaimEvent({ ...base, type: 'claim.cancelled' }).system.senderId, 'C');
});

test('notification text never contains identifiers, aliases or reasons', () => {
  for (const type of ['claim.submitted', 'claim.chat_opened', 'claim.approved', 'claim.rejected', 'claim.cancelled', 'claim.expired']) {
    const r = forClaimEvent({ ...base, type, reason: 'suspicious_behavior' });
    const text = JSON.stringify(r.notifications.map(({ title, body }) => ({ title, body })));
    assert.ok(!/suspicious|alias|@/i.test(text), `${type}: ${text}`);
  }
});
