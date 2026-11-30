const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTimeline } = require('../../src/serializers/timeline');

const row = (from, to, at, note = null) => ({ from_status: from, to_status: to, created_at: new Date(`2026-11-0${at}T10:00:00Z`), note });
const FULL = [
  row(null, 'active', 1, 'Report created'),
  row('active', 'claim_pending', 2, 'A claim is awaiting review'),
  row('claim_pending', 'verified', 3, 'Ownership verified by the finder'),
  row('verified', 'handover_pending', 4, 'Handover arranged'),
  row('handover_pending', 'returned', 5, 'Handover completed'),
  row('returned', 'closed', 6, 'Both parties confirmed the handover'),
];
const found = (status) => ({ type: 'found', status });
const keys = (t) => t.steps.map((s) => `${s.key}:${s.state}`);

test('owner: every step of a finished handover renders, in order, with notes', () => {
  const t = buildTimeline({ rows: FULL, item: found('closed'), viewer: 'owner' });
  assert.deepEqual(t.steps.map((s) => s.label), ['Reported', 'Claim under review', 'Ownership verified', 'Handover arranged', 'Item returned', 'Closed']);
  assert.ok(t.steps.every((s) => s.state === 'done'), 'a closed item has nothing current or upcoming');
  assert.equal(t.steps[2].note, 'Ownership verified by the finder');
});

test('owner: the latest step is current and the rest of the happy path is upcoming', () => {
  const t = buildTimeline({ rows: FULL.slice(0, 3), item: found('verified'), viewer: 'owner' });
  assert.deepEqual(keys(t), ['active:done', 'claim_pending:done', 'verified:current', 'handover_pending:upcoming', 'returned:upcoming', 'closed:upcoming']);
  const fresh = buildTimeline({ rows: FULL.slice(0, 1), item: found('active'), viewer: 'owner' });
  assert.deepEqual(keys(fresh), ['active:current', 'claim_pending:upcoming', 'verified:upcoming', 'handover_pending:upcoming', 'returned:upcoming', 'closed:upcoming']);
});

test('owner: a re-opened item shows "Open again" and keeps the history honest', () => {
  const rows = [row(null, 'active', 1), row('active', 'claim_pending', 2), row('claim_pending', 'active', 3, 'No open claims left')];
  const t = buildTimeline({ rows, item: found('active'), viewer: 'owner' });
  assert.deepEqual(t.steps.slice(0, 3).map((s) => s.label), ['Reported', 'Claim under review', 'Open again']);
  assert.equal(t.steps[2].state, 'current');
});

test('owner: expired / removed are terminal, nothing is upcoming', () => {
  const exp = buildTimeline({ rows: [row(null, 'active', 1), row('active', 'expired', 2)], item: found('expired'), viewer: 'owner' });
  assert.deepEqual(keys(exp), ['active:done', 'expired:done']);
  const rem = buildTimeline({ rows: [row(null, 'active', 1), row('active', 'removed', 2)], item: found('removed'), viewer: 'owner' });
  assert.equal(rem.steps.at(-1).label, 'Removed by a moderator');
});

test('lost items have no claim path to show as upcoming', () => {
  const t = buildTimeline({ rows: [row(null, 'active', 1)], item: { type: 'lost', status: 'active' }, viewer: 'owner' });
  assert.deepEqual(keys(t), ['active:current']);
});

test('claimant: only the milestones of their own journey, from their claim on, and no notes', () => {
  const rows = [
    row(null, 'active', 1), row('active', 'claim_pending', 2), row('claim_pending', 'active', 3), // someone else came and went first
    row('active', 'claim_pending', 4), row('claim_pending', 'verified', 5, 'Ownership verified by the finder'),
    row('verified', 'handover_pending', 6, 'Handover arranged'),
  ];
  const t = buildTimeline({ rows, item: found('handover_pending'), viewer: 'claimant', claimCreatedAt: new Date('2026-11-04T09:00:00Z') });
  assert.deepEqual(keys(t), ['claim_submitted:done', 'verified:done', 'handover_pending:current', 'returned:upcoming', 'closed:upcoming']);
  assert.ok(t.steps.every((s) => s.note === null));
});

test('claimant: milestones from before their claim (someone else\'s earlier journey) are not shown', () => {
  const rows = [row(null, 'active', 1), row('active', 'claim_pending', 2), row('claim_pending', 'verified', 3), row('verified', 'active', 4, 'Claim withdrawn'), row('active', 'claim_pending', 5)];
  const t = buildTimeline({ rows, item: found('claim_pending'), viewer: 'claimant', claimCreatedAt: new Date('2026-11-05T09:00:00Z') });
  assert.deepEqual(keys(t), ['claim_submitted:current', 'verified:upcoming', 'handover_pending:upcoming', 'returned:upcoming', 'closed:upcoming']);
});

test('the timeline never carries user ids or other history columns', () => {
  const t = buildTimeline({ rows: [{ ...row(null, 'active', 1), actor_id: 'SECRET-USER-ID' }], item: found('active'), viewer: 'owner' });
  assert.ok(!JSON.stringify(t).includes('SECRET-USER-ID'));
  for (const s of t.steps) assert.deepEqual(Object.keys(s).sort(), ['at', 'key', 'label', 'note', 'state']);
});
