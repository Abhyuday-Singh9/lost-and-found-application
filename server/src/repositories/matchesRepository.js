const { db } = require('../db/knex');
const C = require('../config/constants');

// Explicit column lists. Candidate rows carry user_id (to skip your own items and to know whom to tell); they only ever
// feed the scoring code and are never serialised. Exact coordinates, notes and embeddings are never selected here.
const ITEM_COLUMNS = [
  'i.id', 'i.user_id', 'i.type', 'i.category_id', 'i.title', 'i.public_description', 'i.color', 'i.brand', 'i.event_at',
  'i.public_lat', 'i.public_lng', 'i.is_sensitive', 'i.doc_subtype', 'i.status', 'i.expires_at',
];
const MATCH_COLUMNS = ['m.id', 'm.lost_item_id', 'm.found_item_id', 'm.score', 'm.breakdown_json', 'm.status', 'm.created_at'];
const OPEN_STATUSES = ['active', 'claim_pending'];
const ENDED_STATUSES = ['closed', 'expired', 'removed', 'returned'];

const findAnchor = (id) => db('items as i').where('i.id', id).first(ITEM_COLUMNS);

/**
 * Opposite-type, same-category items of OTHER users that are still open, inside the time window and bounding box.
 * The best `limit` are kept, ranked by closeness (place and time) to the anchor, NOT by recency, so in a busy area the
 * right older item is not the one that gets cut. `truncated` tells the caller the cap was hit.
 */
async function findCandidates({ anchor, range, bbox, now, limit }) {
  const wantType = anchor.type === 'lost' ? 'found' : 'lost';
  const statuses = wantType === 'found' ? C.PUBLIC_STATUSES : ['active'];
  const qb = db('items as i')
    .where('i.type', wantType)
    .whereIn('i.status', statuses) // uses idx_items_browse / idx_items_match_geo (type, status, category_id, event_at, public_lat)
    .where('i.category_id', anchor.category_id)
    .where('i.user_id', '<>', anchor.user_id)
    .where('i.expires_at', '>', now)
    .whereBetween('i.event_at', [range.from, range.to])
    .whereBetween('i.public_lat', [bbox.minLat, bbox.maxLat]);
  if (!bbox.crossesAntimeridian) qb.whereBetween('i.public_lng', [bbox.minLng, bbox.maxLng]);
  // Rough rank: manhattan distance in km (1 deg ~ 111 km), scaled by the max distance, plus days apart scaled by the max days.
  qb.orderByRaw(
    '((ABS(i.public_lat - ?) + ABS(i.public_lng - ?)) * 111) / ? + ABS(TIMESTAMPDIFF(HOUR, i.event_at, ?)) / ? ASC, i.id DESC',
    [Number(anchor.public_lat), Number(anchor.public_lng), C.MATCH_MAX_DISTANCE_KM, anchor.event_at, C.MATCH_MAX_DAYS * 24],
  );
  const rows = await qb.limit(limit + 1).select(ITEM_COLUMNS);
  return { rows: rows.slice(0, limit), truncated: rows.length > limit };
}

/** item id -> [dHash...]. `publicOnly` = only photos that are shown to everyone (the found side of a pair). */
async function phashesByItem(ids, { publicOnly }) {
  const out = new Map();
  if (!ids.length) return out;
  const qb = db('item_images').whereIn('item_id', ids).whereNotNull('phash');
  if (publicOnly) qb.where({ is_public: 1 });
  for (const r of await qb.select('item_id', 'phash')) (out.get(r.item_id) || out.set(r.item_id, []).get(r.item_id)).push(r.phash);
  return out;
}

const existingFor = (anchor) =>
  db('matches')
    .where(anchor.type === 'lost' ? 'lost_item_id' : 'found_item_id', anchor.id)
    .select('id', 'lost_item_id', 'found_item_id', 'score', 'status', 'notify_ok', 'notified_at');

/**
 * Batched upsert (one statement per chunk instead of one per pair). `status` and `notified_at` are never touched, so a
 * viewed/dismissed pair stays that way and nobody is told twice. rows: [{ lostId, foundId, score, breakdown, notifyOk }]
 */
async function upsertMany(rows) {
  for (let i = 0; i < rows.length; i += C.MATCH_UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + C.MATCH_UPSERT_CHUNK).map((r) => ({
      lost_item_id: r.lostId,
      found_item_id: r.foundId,
      score: r.score,
      breakdown_json: JSON.stringify(r.breakdown),
      notify_ok: r.notifyOk ? 1 : 0,
    }));
    // eslint-disable-next-line no-await-in-loop
    await db('matches').insert(chunk).onConflict(['lost_item_id', 'found_item_id']).merge(['score', 'breakdown_json', 'notify_ok']);
  }
}

/** Removes pairs that no longer qualify. Dismissed rows are kept (the owner's decision outlives a re-score). */
async function deleteMatches(ids) {
  let n = 0;
  for (let i = 0; i < ids.length; i += 500) {
    // eslint-disable-next-line no-await-in-loop
    n += await db('matches').whereIn('id', ids.slice(i, i + 500)).whereIn('status', ['suggested', 'viewed']).del();
  }
  return n;
}

// ------------------------------------------------------------------------------------------ notification state (DB-held)

const unnotifiedBase = () =>
  db('matches as m')
    .join('items as l', 'l.id', 'm.lost_item_id')
    .where({ 'm.notify_ok': 1, 'm.status': 'suggested', 'l.status': 'active' })
    .whereNull('m.notified_at')
    .select('m.id', 'm.lost_item_id', 'm.score', 'l.user_id as owner_id');

/** Suggestions of this anchor that still have to be announced to the lost item's owner. */
const unnotifiedFor = (anchor) => unnotifiedBase().where(anchor.type === 'lost' ? 'm.lost_item_id' : 'm.found_item_id', anchor.id);

/** Global retry list (the sweep): anything whose notification failed or was lost in a crash. */
const pendingNotifications = (now, limit) => unnotifiedBase().where('l.expires_at', '>', now).orderBy('m.score', 'desc').limit(limit);

/** Atomic claim: returns how many rows THIS caller flipped. 0 = somebody else already announced them. */
const claimNotified = (ids, now = new Date()) =>
  db('matches').whereIn('id', ids).whereNull('notified_at').where('status', 'suggested').update({ notified_at: now });

const releaseNotified = (ids) => db('matches').whereIn('id', ids).update({ notified_at: null });

// ------------------------------------------------------------------------------------------ reads (scoped by the caller)

// Every read below is scoped to the lost item's owner by the caller; a match id alone never grants access.
const listForLost = (lostId, limit) =>
  db('matches as m').where('m.lost_item_id', lostId).whereNot('m.status', 'dismissed').orderBy([{ column: 'm.score', order: 'desc' }, { column: 'm.id', order: 'desc' }]).limit(limit).select(MATCH_COLUMNS);

const listForOwner = (userId, limit) =>
  db('matches as m')
    .join('items as l', 'l.id', 'm.lost_item_id')
    .where('l.user_id', userId)
    .where('l.status', 'active')
    .whereNot('m.status', 'dismissed')
    .orderBy([{ column: 'm.score', order: 'desc' }, { column: 'm.id', order: 'desc' }])
    .limit(limit)
    .select([...MATCH_COLUMNS, 'l.title as lost_title']);

const findForOwner = (userId, matchId) =>
  db('matches as m').join('items as l', 'l.id', 'm.lost_item_id').where({ 'm.id': matchId, 'l.user_id': userId }).first('m.id', 'm.status');

const setStatus = (id, fromStatuses, to) => db('matches').where({ id }).whereIn('status', fromStatuses).update({ status: to });

/** Newest claim of this user on each of the items (any status), so a match can say "you already claimed this". */
async function claimsOn(userId, itemIds) {
  const out = new Map();
  if (!itemIds.length) return out;
  const rows = await db('claims').where({ claimant_id: userId }).whereIn('item_id', itemIds).orderBy('created_at', 'desc').select('id', 'item_id', 'status');
  for (const r of rows) if (!out.has(r.item_id)) out.set(r.item_id, { id: r.id, status: r.status });
  return out;
}

// ------------------------------------------------------------------------------------------ job bookkeeping

// items.match_checked_at: NULL = never scored or changed since (dirty); otherwise when the last full run finished.
// This replaces the old correlated NOT EXISTS over `matches` and the created_at window, which did not scale.
const markDirty = (id) => db('items').where({ id }).update({ match_checked_at: null });
const markChecked = (id, now) => db('items').where({ id }).update({ match_checked_at: now });

/** Open items never scored (or marked dirty by a new photo/edit). Oldest first = fair backlog drain. */
const dirtyOpenItemIds = (now, limit) =>
  db('items').whereIn('status', OPEN_STATUSES).where('expires_at', '>', now).whereNull('match_checked_at').orderBy('id', 'asc').limit(limit).pluck('id');

/** Open items whose last full run is older than `quietSince`: least recently checked first, so nothing starves. */
const staleCheckedOpenItemIds = (quietSince, now, limit) =>
  db('items').whereIn('status', OPEN_STATUSES).where('expires_at', '>', now).where('match_checked_at', '<', quietSince).orderBy('match_checked_at', 'asc').limit(limit).pluck('id');

/** Deletes at most `limit` matches whose lost or found item has ended and that were untouched since `before`. Returns the count. */
async function deleteEnded(before, limit) {
  const ids = await db('matches as m')
    .join('items as l', 'l.id', 'm.lost_item_id')
    .join('items as f', 'f.id', 'm.found_item_id')
    .where('m.updated_at', '<', before)
    .where(function ended() { this.whereIn('l.status', ENDED_STATUSES).orWhereIn('f.status', ENDED_STATUSES); })
    .limit(limit)
    .pluck('m.id');
  if (!ids.length) return 0;
  return db('matches').whereIn('id', ids).del();
}

/**
 * Runs `fn` only if no other app instance holds the named MySQL advisory lock (jobs are idempotent, so this is about not
 * doing the same work N times). Holds one pooled connection while running. Disable with MATCH_USE_JOB_LOCK=false.
 * Returns { ran, value }.
 */
async function withLock(name, fn) {
  if (!C.MATCH_USE_JOB_LOCK) return { ran: true, value: await fn() };
  return db.transaction(async (trx) => {
    const [rows] = await trx.raw('SELECT GET_LOCK(?, 0) AS ok', [name]);
    if (Number(rows[0].ok) !== 1) return { ran: false, value: undefined };
    try {
      return { ran: true, value: await fn() };
    } finally {
      await trx.raw('SELECT RELEASE_LOCK(?)', [name]);
    }
  });
}

module.exports = {
  findAnchor, findCandidates, phashesByItem, existingFor, upsertMany, deleteMatches,
  unnotifiedFor, pendingNotifications, claimNotified, releaseNotified,
  listForLost, listForOwner, findForOwner, setStatus, claimsOn,
  markDirty, markChecked, dirtyOpenItemIds, staleCheckedOpenItemIds, deleteEnded, withLock,
};
