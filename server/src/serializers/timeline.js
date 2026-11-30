// Pure builder for the StatusTimeline (guide 6.1 + Phase 7). Input = rows of item_status_history; output = the steps the
// UI draws, in order, each `done`, `current` or `upcoming`. No DB, no ids: only labels, timestamps and (for the owner) the
// system-written notes.
//
//   owner   : every transition, including re-openings, with notes; then the steps still ahead (found items only).
//   claimant: only the milestones of their own journey (verified, handover, returned, closed), starting at their claim,
//             and no notes. They never see other people's claims opening or closing the item.
const LABELS = {
  draft: 'Draft',
  active: 'Reported',
  claim_pending: 'Claim under review',
  verified: 'Ownership verified',
  handover_pending: 'Handover arranged',
  returned: 'Item returned',
  closed: 'Closed',
  expired: 'Expired',
  removed: 'Removed by a moderator',
};
const PATH = ['active', 'claim_pending', 'verified', 'handover_pending', 'returned', 'closed']; // the happy path of a found item
const TERMINAL = new Set(['closed', 'expired', 'removed']);
const CLAIMANT_MILESTONES = new Set(['verified', 'handover_pending', 'returned', 'closed']);

const labelFor = (row) => (row.to_status === 'active' ? (row.from_status && row.from_status !== 'draft' ? 'Open again' : 'Reported') : LABELS[row.to_status] || row.to_status);
const ts = (v) => new Date(v).getTime();

function buildTimeline({ rows, item, viewer, claimCreatedAt = null }) {
  let steps;
  if (viewer === 'claimant') {
    steps = claimCreatedAt ? [{ key: 'claim_submitted', label: 'Claim submitted', at: claimCreatedAt, note: null }] : [];
    for (const r of rows) {
      if (!CLAIMANT_MILESTONES.has(r.to_status)) continue;
      if (claimCreatedAt && ts(r.created_at) < ts(claimCreatedAt)) continue;
      steps.push({ key: r.to_status, label: labelFor(r), at: r.created_at, note: null });
    }
  } else {
    steps = rows.map((r) => ({ key: r.to_status, label: labelFor(r), at: r.created_at, note: r.note || null }));
  }

  const finished = TERMINAL.has(item.status);
  const done = steps.map((s, i) => ({ ...s, state: i === steps.length - 1 && !finished ? 'current' : 'done' }));

  const upcoming = [];
  const idx = PATH.indexOf(item.status);
  if (item.type === 'found' && !finished && idx >= 0) {
    // A claimant's own journey starts after "claim under review", so they are not shown that step as pending.
    const first = viewer === 'claimant' ? Math.max(idx + 1, PATH.indexOf('verified')) : idx + 1;
    for (const key of PATH.slice(first)) upcoming.push({ key, label: LABELS[key], at: null, note: null, state: 'upcoming' });
  }
  return { viewer, status: item.status, steps: [...done, ...upcoming] };
}

module.exports = { buildTimeline, LABELS, PATH };
