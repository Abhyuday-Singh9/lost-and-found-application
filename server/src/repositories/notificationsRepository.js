const { db } = require('../db/knex');

const COLUMNS = ['id', 'type', 'title', 'body', 'data_json', 'read_at', 'created_at'];

async function insert(row) {
  const [id] = await db('notifications').insert({
    user_id: row.user_id,
    type: row.type,
    title: String(row.title).slice(0, 160),
    body: row.body ? String(row.body).slice(0, 500) : null,
    data_json: row.data ? JSON.stringify(row.data) : null,
  });
  return Number(id);
}

// Every query is scoped by user_id: a notification id alone never grants access.
const findOwned = (userId, id) => db('notifications').where({ user_id: userId, id }).first(COLUMNS);

function listForUser(userId, { afterId, beforeId, limit, unreadOnly }) {
  const qb = db('notifications').where({ user_id: userId });
  if (unreadOnly) qb.whereNull('read_at');
  if (afterId !== undefined) return qb.where('id', '>', afterId).orderBy('id', 'asc').limit(limit).select(COLUMNS);
  if (beforeId !== undefined) qb.where('id', '<', beforeId);
  return qb.orderBy('id', 'desc').limit(limit).select(COLUMNS);
}

const unreadCount = async (userId) =>
  Number((await db('notifications').where({ user_id: userId }).whereNull('read_at').count({ n: '*' }).first()).n);

const markRead = (userId, id) => db('notifications').where({ user_id: userId, id }).whereNull('read_at').update({ read_at: db.fn.now() });
const markAllRead = (userId) => db('notifications').where({ user_id: userId }).whereNull('read_at').update({ read_at: db.fn.now() });

// Used to avoid piling up "new message" rows for a claim the user has not opened yet.
const findUnreadForClaim = (userId, type, claimId) =>
  db('notifications')
    .where({ user_id: userId, type })
    .whereNull('read_at')
    .whereRaw("JSON_UNQUOTE(JSON_EXTRACT(data_json, '$.claim_id')) = ?", [claimId])
    .first('id');

// Same idea for notifications that belong to an item rather than a claim (match suggestions). `field` is whitelisted
// because it becomes part of the JSON path.
const DATA_FIELDS = { claim_id: '$.claim_id', item_id: '$.item_id' };
const findUnreadByData = (userId, type, field, value) =>
  db('notifications')
    .where({ user_id: userId, type })
    .whereNull('read_at')
    .whereRaw('JSON_UNQUOTE(JSON_EXTRACT(data_json, ?)) = ?', [DATA_FIELDS[field], String(value)])
    .first('id');

module.exports = { insert, findOwned, listForUser, unreadCount, markRead, markAllRead, findUnreadForClaim, findUnreadByData };
