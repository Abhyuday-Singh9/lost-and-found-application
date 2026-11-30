const { AppError, forbidden } = require('../utils/errors');
const historyRepo = require('../repositories/historyRepository');
const EventEmitter = require('node:events');

const { canTransition, TRANSITIONS } = require('./itemTransitions');

const itemEvents = new EventEmitter(); // Phase 6 subscribes here to create notifications

/**
 * The ONLY place item.status may change. Rejects illegal moves, writes item_status_history.
 * `trx` must be a knex transaction.
 */
async function transitionItem(trx, itemId, to, actor, note = null) {
  const row = await trx('items').where({ id: itemId }).forUpdate().first('id', 'status');
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Item not found.');
  const from = row.status;
  if (!canTransition(from, to)) {
    throw new AppError(409, 'ILLEGAL_TRANSITION', `Cannot move item from "${from}" to "${to}".`);
  }
  if (to === 'removed' && !(actor && ['moderator', 'admin'].includes(actor.role))) {
    throw forbidden('Only moderators can remove items.');
  }
  await trx('items').where({ id: itemId }).update({ status: to });
  await historyRepo.add(trx, {
    item_id: itemId,
    from_status: from,
    to_status: to,
    actor_id: actor ? actor.id : null,
    note,
  });
  itemEvents.emit('transition', { itemId, from, to, actorId: actor ? actor.id : null });
  return { from, to };
}

module.exports = { TRANSITIONS, canTransition, transitionItem, itemEvents };
