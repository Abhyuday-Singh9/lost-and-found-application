const { db } = require('../db/knex');

const insertMany = (trx, rows) => (rows.length ? trx('verification_questions').insert(rows) : Promise.resolve());
const listForItem = (itemId, conn = db) =>
  conn('verification_questions').where({ item_id: itemId }).orderBy('position').select();
const countForItems = async (itemIds) => {
  if (!itemIds.length) return new Map();
  const rows = await db('verification_questions')
    .whereIn('item_id', itemIds)
    .groupBy('item_id')
    .select('item_id')
    .count({ n: '*' });
  return new Map(rows.map((r) => [r.item_id, Number(r.n)]));
};

module.exports = { insertMany, listForItem, countForItems };
