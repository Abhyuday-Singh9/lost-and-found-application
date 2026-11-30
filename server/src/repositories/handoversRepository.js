const { db } = require('../db/knex');

// Explicit column lists only; code_hash / code_nonce never leave the service layer.
const COLUMNS = [
  'claim_id', 'code_hash', 'code_nonce', 'code_expires_at', 'issued_at', 'attempts', 'reissue_count', 'method',
  'meet_at', 'meet_location_text', 'meet_lat', 'meet_lng', 'completed_at', 'claimant_confirmed', 'finder_confirmed',
  'claimant_rating', 'rated_at',
];

const findByClaim = (claimId, conn = db) => conn('handovers').where({ claim_id: claimId }).first(COLUMNS);
const lockByClaim = (trx, claimId) => trx('handovers').where({ claim_id: claimId }).forUpdate().first(COLUMNS);
const insert = (trx, row) => trx('handovers').insert(row);
const update = (trx, claimId, patch) => trx('handovers').where({ claim_id: claimId }).update(patch);
const incrementAttempts = (trx, claimId) => trx('handovers').where({ claim_id: claimId }).increment('attempts', 1);

// ---- jobs (scheduled in Phase 8) ----
// Claims whose handover code expired more than the grace period ago (nobody showed up / nobody re-issued).
const claimIdsWithExpiredHandover = (before) =>
  db('handovers as h')
    .join('claims as c', 'c.id', 'h.claim_id')
    .where('c.status', 'handover_pending')
    .where('h.code_expires_at', '<', before)
    .pluck('c.id');

// Approved claims for which the finder never arranged a handover.
const approvedWithoutHandover = (before) =>
  db('claims as c')
    .leftJoin('handovers as h', 'h.claim_id', 'c.id')
    .where('c.status', 'approved')
    .whereNull('h.claim_id')
    .where('c.updated_at', '<', before)
    .pluck('c.id');

// Items that were returned a while ago but never got both confirmations.
const returnedItemIdsBefore = (before) =>
  db('items as i')
    .join('claims as c', 'c.item_id', 'i.id')
    .join('handovers as h', 'h.claim_id', 'c.id')
    .where('i.status', 'returned')
    .where('c.status', 'completed')
    .where('h.completed_at', '<', before)
    .groupBy('i.id')
    .pluck('i.id');

module.exports = {
  findByClaim, lockByClaim, insert, update, incrementAttempts,
  claimIdsWithExpiredHandover, approvedWithoutHandover, returnedItemIdsBefore,
};
