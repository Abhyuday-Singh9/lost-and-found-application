// Matching engine (Phase 8). Suggests "this found item may be what you lost" to the owner of a LOST report.
//
// When it runs: after a report is created or a relevant photo is added (fire-and-forget via `schedule`, after commit),
// and from the jobs (`sweepRecent`, `rematchQuiet`), which pick up anything marked dirty or not checked for a while.
// Every run is idempotent: a pair is stored once (UNIQUE lost+found) and re-scoring only updates it.
//
// Scale design:
//   - `schedule` goes through a bounded, de-duplicated in-process queue with limited concurrency (no unbounded promise
//     pile-up under a traffic spike). Overflow is not lost: the item is marked dirty and the sweep drains it.
//   - Work tracking lives in the DB (items.match_checked_at), not in a "created in the last 48 h" window.
//   - Pairs are written in batches; stale pairs (no longer eligible) are removed.
//   - "Told once" is stored per pair (matches.notified_at, claimed atomically), so a failed or crashed notification is
//     retried by the sweep instead of being lost, and two instances can never both announce the same pair.
//   - Jobs take an advisory lock so N app instances don't repeat the same sweep.
//
// Privacy rules (Decision 61): only fuzzed public coordinates, public wording and PUBLIC photos of the found item are
// compared; scores and weights are never returned; the finder is never told who might own the item.
const C = require('../config/constants');
const { env } = require('../config/env');
const repo = require('../repositories/matchesRepository');
const itemsRepo = require('../repositories/itemsRepository');
const notifications = require('./notificationsService');
const { scorePair, candidateEventRange } = require('./matchingRules');
const { bboxForRadius } = require('./geo');
const { hydratePublic } = require('./itemViews');
const { matchView } = require('../serializers/matchViews');
const { notFound } = require('../utils/errors');
const logger = require('../utils/logger');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** An item takes part in matching while it is open for business and not past its expiry. */
function isMatchable(item, now) {
  const open = item.type === 'lost' ? item.status === 'active' : C.PUBLIC_STATUSES.includes(item.status);
  return open && new Date(item.expires_at) > now;
}

const matchNotification = (lostItemId, matchId) => ({
  type: 'match.new',
  title: 'Possible match for your lost item',
  body: 'A found item looks similar to what you reported. Open your matches to take a look.', // generic: nothing about the item
  data: { item_id: lostItemId, match_id: matchId },
});

async function forEachLimit(list, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (i < list.length) {
      const item = list[i];
      i += 1;
      // eslint-disable-next-line no-await-in-loop
      await fn(item);
    }
  });
  await Promise.all(workers);
}

// ------------------------------------------------------------------------------------------ notifications

/**
 * rows: unannounced suggestions ({ id, lost_item_id, score, owner_id }). One notification per lost item, however many
 * suggestions are waiting. The DB claim (notified_at) is the single source of truth for "already told".
 */
async function notifyPending(rows) {
  const byLost = new Map();
  for (const r of rows) {
    const g = byLost.get(r.lost_item_id) || { ownerId: r.owner_id, ids: [], best: r };
    g.ids.push(r.id);
    if (Number(r.score) > Number(g.best.score)) g.best = r;
    byLost.set(r.lost_item_id, g);
  }
  let sent = 0;
  for (const [lostId, g] of byLost) {
    // eslint-disable-next-line no-await-in-loop
    if (!(await repo.claimNotified(g.ids))) continue; // another run/instance announced them first
    try {
      // `dedupe`: while one suggestion for this lost item is still unread, further ones just join the list.
      // eslint-disable-next-line no-await-in-loop
      if (await notifications.notify(g.ownerId, matchNotification(lostId, Number(g.best.id)), { dedupe: true })) sent += 1;
    } catch (err) {
      logger.warn({ err: err.message }, 'match notification failed'); // never PII
      // eslint-disable-next-line no-await-in-loop
      await repo.releaseNotified(g.ids).catch((releaseError) => {
        logger.error({ err: releaseError.message }, 'failed to release matching notification claim');
      }); // un-claim: the sweep retries
    }
  }
  return sent;
}

/** Retries notifications that failed or were interrupted. Called by the sweep. */
async function retryNotifications(now = new Date()) {
  return notifyPending(await repo.pendingNotifications(now, C.MATCH_NOTIFY_RETRY_BATCH));
}

// ------------------------------------------------------------------------------------------ the run

/**
 * Scores one item against every plausible counterpart and stores/refreshes/removes the matches. Works for lost and found
 * items. Returns counters (useful in logs and tests).
 */
async function runForItem(itemId, { now = new Date() } = {}) {
  const result = { candidates: 0, matched: 0, created: 0, updated: 0, removed: 0, notified: 0, truncated: false };
  const anchor = await repo.findAnchor(itemId);
  if (!anchor || !isMatchable(anchor, now)) return result;

  const radiusKm = anchor.is_sensitive ? C.MATCH_SENSITIVE_MAX_KM : C.MATCH_MAX_DISTANCE_KM; // a sensitive pair is capped at 3 km
  const { rows: candidates, truncated } = await repo.findCandidates({
    anchor,
    range: candidateEventRange(anchor.type, anchor.event_at),
    bbox: bboxForRadius(Number(anchor.public_lat), Number(anchor.public_lng), radiusKm),
    now,
    limit: C.MATCH_CANDIDATE_LIMIT,
  });
  result.candidates = candidates.length;
  result.truncated = truncated;
  if (truncated) logger.warn({ item_id: itemId, limit: C.MATCH_CANDIDATE_LIMIT }, 'matching: candidate limit reached');

  const pairs = candidates.map((cand) => (anchor.type === 'lost' ? { lost: anchor, found: cand } : { lost: cand, found: anchor }));
  const [lostPhotos, foundPhotos, existingRows] = await Promise.all([
    repo.phashesByItem([...new Set(pairs.map((p) => p.lost.id))], { publicOnly: false }), // a lost item's own photos
    repo.phashesByItem([...new Set(pairs.map((p) => p.found.id))], { publicOnly: true }), // a found item: public ones only
    repo.existingFor(anchor),
  ]);
  const existing = new Map(existingRows.map((r) => [`${r.lost_item_id}|${r.found_item_id}`, r]));

  const upserts = [];
  const keep = new Set(); // pairs that still qualify
  const scored = new Set(); // pairs that were actually evaluated this run
  for (const { lost, found } of pairs) {
    const key = `${lost.id}|${found.id}`;
    scored.add(key);
    const r = scorePair(lost, found, { lost: lostPhotos.get(lost.id) || [], found: foundPhotos.get(found.id) || [] });
    if (!r.eligible || r.score < C.MATCH_STORE_MIN) continue;
    keep.add(key);
    result.matched += 1;

    // Stored on place + time + a little wording; ANNOUNCED only with independent evidence (`strong`) at a decent score.
    const notifyOk = r.strong && r.score >= C.MATCH_NOTIFY_MIN;
    const prev = existing.get(key);
    const row = { lostId: lost.id, foundId: found.id, score: r.score, notifyOk, breakdown: { components: r.components, reasons: r.reasons, distance_km: r.distance_km } };
    if (!prev) {
      upserts.push(row);
      result.created += 1;
    } else if (Math.abs(Number(prev.score) - r.score) >= 0.1 || Boolean(prev.notify_ok) !== notifyOk) {
      upserts.push(row); // status (viewed/dismissed) and notified_at are never touched here
      result.updated += 1;
    }
  }

  // Stale suggestions: the pair no longer qualifies (item edited, counterpart closed/moved...). Dismissed rows stay.
  // When the candidate list was cut off, only pairs that were really evaluated may be removed.
  const stale = [];
  for (const [key, prev] of existing) {
    if (keep.has(key) || !['suggested', 'viewed'].includes(prev.status)) continue;
    if (scored.has(key) || !truncated) stale.push(prev.id);
  }

  if (upserts.length) await repo.upsertMany(upserts);
  if (stale.length) result.removed = await repo.deleteMatches(stale);

  const waiting = upserts.some((u) => u.notifyOk) || existingRows.some((p) => p.notify_ok && !p.notified_at && p.status === 'suggested');
  if (waiting) result.notified = await notifyPending(await repo.unnotifiedFor(anchor));

  await repo.markChecked(itemId, now); // only after a full, successful run: a failed run stays dirty for the sweep
  return result;
}

// ------------------------------------------------------------------------------------------ in-process scheduling

const queued = new Set(); // waiting for a slot
const inflight = new Set(); // running now
const redo = new Set(); // asked again while running: run once more afterwards
const active = new Set(); // promises, for idle()
let running = 0;

function pump() {
  while (running < C.MATCH_CONCURRENCY && queued.size) {
    const id = queued.values().next().value;
    queued.delete(id);
    inflight.add(id);
    running += 1;
    const p = runForItem(id)
      .catch((err) => logger.error({ err: err.message }, 'matching run failed')) // item stays dirty: the sweep retries
      .finally(() => {
        inflight.delete(id);
        running -= 1;
        active.delete(p);
        if (redo.delete(id)) queued.add(id);
        pump();
      });
    active.add(p);
  }
}

function enqueue(id) {
  if (inflight.has(id)) { redo.add(id); return; }
  if (queued.has(id)) return; // coalesce duplicates
  if (queued.size >= C.MATCH_QUEUE_MAX) {
    logger.warn({ queued: queued.size }, 'matching queue full: item left dirty for the sweep');
    return;
  }
  queued.add(id);
  pump();
}

/**
 * Fire-and-forget after a commit. Never throws, never delays the request, does nothing when MATCHING_ENABLED=false.
 * The item is marked dirty first, so whatever happens to this process the sweep will still pick it up.
 */
function schedule(itemId) {
  if (!env.MATCHING_ENABLED) return;
  const p = repo.markDirty(itemId)
    .catch((err) => logger.warn({ err: err.message }, 'matching: markDirty failed'))
    .then(() => enqueue(itemId))
    .finally(() => active.delete(p));
  active.add(p);
}

/** Marks an item for re-matching without running it now (e.g. after an edit). */
const markDirty = (itemId) => repo.markDirty(itemId);

/** Resolves when every scheduled run has finished (tests and graceful shutdown). */
async function idle() {
  while (active.size || queued.size) {
    if (!active.size && queued.size) pump();
    // eslint-disable-next-line no-await-in-loop
    await Promise.allSettled([...active]);
  }
}

// ------------------------------------------------------------------------------------------ jobs

async function processIds(ids, now) {
  const total = { items: 0, created: 0, notified: 0 };
  await forEachLimit(ids, C.MATCH_SWEEP_CONCURRENCY, async (id) => {
    try {
      const r = await runForItem(id, { now });
      total.items += 1;
      total.created += r.created;
      total.notified += r.notified;
    } catch (err) {
      logger.warn({ err: err.message }, 'matching job: one item failed'); // keep going with the rest
    }
  });
  return total;
}

/** Job: scores items that were never scored or were marked dirty, then retries failed notifications. Idempotent. */
async function sweepRecent({ now = new Date(), limit = 500 } = {}) {
  const { ran, value } = await repo.withLock('matching:sweep', async () => {
    const total = await processIds(await repo.dirtyOpenItemIds(now, limit), now);
    total.retried = await retryNotifications(now);
    return total;
  });
  return ran ? value : { items: 0, created: 0, notified: 0, retried: 0, skipped: true };
}

/** Job: re-scores open items not checked for MATCH_REMATCH_QUIET_HOURS, least recently checked first (guide 12.3). */
async function rematchQuiet({ now = new Date(), limit = C.MATCH_REMATCH_BATCH } = {}) {
  const { ran, value } = await repo.withLock('matching:rematch', async () =>
    processIds(await repo.staleCheckedOpenItemIds(new Date(now.getTime() - C.MATCH_REMATCH_QUIET_HOURS * HOUR), now, limit), now));
  return ran ? value : { items: 0, created: 0, notified: 0, skipped: true };
}

/** Job: drops matches of items that ended long ago, in small batches (no table-wide lock). Returns the number deleted. */
async function cleanup(now = new Date()) {
  const before = new Date(now.getTime() - C.MATCH_RETENTION_DAYS * DAY);
  const { ran, value } = await repo.withLock('matching:cleanup', async () => {
    let total = 0;
    for (let i = 0; i < C.MATCH_CLEANUP_MAX_BATCHES; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const n = await repo.deleteEnded(before, C.MATCH_CLEANUP_BATCH);
      total += n;
      if (n < C.MATCH_CLEANUP_BATCH) break;
    }
    return total;
  });
  return ran ? value : 0;
}

// ------------------------------------------------------------------------------------------ reading (owner only)

async function viewsFor(userId, rows, lostByMatch = null, now = new Date()) {
  const foundIds = [...new Set(rows.map((r) => r.found_item_id))];
  const [publicRows, claims] = await Promise.all([
    itemsRepo.findPublicRowsByIds(foundIds, { statuses: C.PUBLIC_STATUSES, now }),
    repo.claimsOn(userId, foundIds),
  ]);
  const hydrated = new Map((await hydratePublic(publicRows)).map((i) => [i.id, i]));
  const views = [];
  for (const r of rows) {
    const foundItem = hydrated.get(r.found_item_id);
    if (!foundItem) continue; // no longer public (claimed by someone else, closed, expired): not shown
    views.push(matchView(r, { foundItem, claim: claims.get(r.found_item_id), lostItem: lostByMatch ? lostByMatch(r) : null }));
  }
  return views;
}

/** Matches for one of MY lost reports. Everyone else (and found items) gets the same 404 as a missing item. */
async function listForLostItem(itemId, user, now = new Date()) {
  const item = await itemsRepo.findOwnerId(itemId);
  if (!item || item.user_id !== user.id || item.type !== 'lost') throw notFound('Item not found.');
  const rows = await repo.listForLost(itemId, C.MATCH_LIST_LIMIT * 2); // some may be hidden below; trimmed after
  const matches = (await viewsFor(user.id, rows, null, now)).slice(0, C.MATCH_LIST_LIMIT);
  return { item_id: itemId, matches };
}

/** Matches across all my open lost reports. */
async function listMine(user, now = new Date()) {
  const rows = await repo.listForOwner(user.id, C.MATCH_LIST_LIMIT * 3);
  const lostTitle = (r) => ({ id: r.lost_item_id, title: r.lost_title });
  const matches = (await viewsFor(user.id, rows, lostTitle, now)).slice(0, C.MATCH_LIST_LIMIT * 2);
  return { matches, new_count: matches.filter((m) => m.is_new).length };
}

async function ownedMatchOr404(user, matchId) {
  const m = await repo.findForOwner(user.id, matchId);
  if (!m) throw notFound('Match not found.'); // same answer for "missing" and "not yours"
  return m;
}

async function dismiss(user, matchId) {
  await ownedMatchOr404(user, matchId);
  await repo.setStatus(matchId, ['suggested', 'viewed'], 'dismissed');
  return { id: matchId, dismissed: true };
}

async function markViewed(user, matchId) {
  await ownedMatchOr404(user, matchId);
  await repo.setStatus(matchId, ['suggested'], 'viewed'); // never reopens a dismissed match
  return { id: matchId };
}

module.exports = {
  runForItem, schedule, markDirty, idle, sweepRecent, rematchQuiet, cleanup, retryNotifications,
  listForLostItem, listMine, dismiss, markViewed, isMatchable,
};
