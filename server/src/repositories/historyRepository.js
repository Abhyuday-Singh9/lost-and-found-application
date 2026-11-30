const { db } = require('../db/knex');

async function add(trx, row) {
  await trx('item_status_history').insert({
    item_id: row.item_id,
    from_status: row.from_status,
    to_status: row.to_status,
    actor_id: row.actor_id,
    note: row.note ? String(row.note).slice(0, 255) : null,
  });
}

const listForItem = (itemId) =>
  db('item_status_history')
    .where({ item_id: itemId })
    .orderBy('id', 'asc')
    .select('from_status', 'to_status', 'note', 'created_at');

module.exports = { add, listForItem };
