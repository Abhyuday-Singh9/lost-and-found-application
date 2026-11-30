const { db } = require('../db/knex');

const insert = (row) => db('item_images').insert(row);
const count = async (itemId) => Number((await db('item_images').where({ item_id: itemId }).count({ n: '*' }).first()).n);
const findForItem = (itemId, id) => db('item_images').where({ item_id: itemId, id }).first();
const listForItem = (itemId) => db('item_images').where({ item_id: itemId }).orderBy('created_at').select();
const listPublicForItems = (itemIds) =>
  itemIds.length
    ? db('item_images')
        .whereIn('item_id', itemIds)
        .where({ is_public: 1 })
        .whereNotNull('path_public')
        .orderBy('created_at')
        .select('id', 'item_id', 'path_public')
    : Promise.resolve([]);

module.exports = { insert, count, findForItem, listForItem, listPublicForItems };
