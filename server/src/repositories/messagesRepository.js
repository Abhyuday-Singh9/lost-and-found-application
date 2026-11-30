const { db } = require('../db/knex');

// Explicit columns; sender_id is selected only so the serializer can derive finder/claimant, it never reaches a client.
const COLUMNS = ['m.id', 'm.sender_id', 'm.body', 'm.type', 'm.read_at', 'm.created_at', 'u.alias as sender_alias'];
const base = (conn = db) => conn('messages as m').join('users as u', 'u.id', 'm.sender_id').select(COLUMNS);

async function insert(conn, row) {
  const [id] = await conn('messages').insert({
    conversation_id: row.conversation_id,
    sender_id: row.sender_id,
    body: row.body,
    type: row.type || 'text',
  });
  return Number(id);
}

const findById = (id, conn = db) => base(conn).where('m.id', id).first();

/**
 * after_id  -> messages newer than the cursor, ascending (reconnect sync / polling fallback)
 * otherwise -> the newest `limit` messages (optionally older than before_id), returned ascending
 */
async function list(conversationId, { afterId, beforeId, limit }) {
  if (afterId !== undefined) {
    const rows = await base().where('m.conversation_id', conversationId).where('m.id', '>', afterId).orderBy('m.id', 'asc').limit(limit);
    return { rows, hasMoreBefore: false };
  }
  const qb = base().where('m.conversation_id', conversationId);
  if (beforeId !== undefined) qb.where('m.id', '<', beforeId);
  const rows = await qb.orderBy('m.id', 'desc').limit(limit + 1);
  const hasMoreBefore = rows.length > limit;
  return { rows: rows.slice(0, limit).reverse(), hasMoreBefore };
}

// Marks the OTHER party's text messages as read (system lines are never "read receipts"). Returns rows changed.
const markRead = (conversationId, readerId, upToId) => {
  const qb = db('messages')
    .where({ conversation_id: conversationId, type: 'text' })
    .whereNot({ sender_id: readerId })
    .whereNull('read_at');
  if (upToId) qb.where('id', '<=', upToId);
  return qb.update({ read_at: db.fn.now() });
};

const latestId = async (conversationId) => {
  const r = await db('messages').where({ conversation_id: conversationId }).max({ id: 'id' }).first();
  return r && r.id ? Number(r.id) : 0;
};

module.exports = { insert, findById, list, markRead, latestId };
