const EventEmitter = require('node:events');
const { AppError } = require('../utils/errors');
const { canTransitionClaim } = require('./claimTransitions');

// Phase 6 subscribes here (notifications + sockets). Events are emitted only AFTER the transaction commits.
const claimEvents = new EventEmitter();

/**
 * The ONLY place claims.status may change. `trx` must be a knex transaction and the item row
 * should already be locked (claimsRepo.lockItem). `collect` receives events to emit after commit.
 */
async function transitionClaim(trx, claimId, to, { reason, collect, type } = {}) {
  const row = await trx('claims').where({ id: claimId }).forUpdate().first('id', 'item_id', 'claimant_id', 'status');
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Claim not found.');
  if (!canTransitionClaim(row.status, to)) {
    throw new AppError(409, 'ILLEGAL_TRANSITION', `Cannot move claim from "${row.status}" to "${to}".`);
  }
  const patch = { status: to };
  if (reason !== undefined) patch.final_decision_reason = reason;
  await trx('claims').where({ id: claimId }).update(patch);
  if (collect) {
    collect.push({ type: type || `claim.${to}`, claimId, itemId: row.item_id, claimantId: row.claimant_id, from: row.status, to, reason: reason === undefined ? null : reason });
  }
  return { from: row.status, to };
}

function emitAll(events) {
  for (const e of events) {
    try {
      claimEvents.emit('event', e);
    } catch {
      /* a failing subscriber must never break the request */
    }
  }
}

module.exports = { claimEvents, transitionClaim, emitAll };
