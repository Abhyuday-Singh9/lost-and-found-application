const { db } = require('../db/knex');

// ---- refresh tokens ----
const insertRefresh = (trx, row) => (trx || db)('refresh_tokens').insert(row);
const findRefreshForUpdate = (trx, hash) =>
  trx('refresh_tokens').where({ token_hash: hash }).forUpdate().first();
const revokeRefresh = (trx, id) => trx('refresh_tokens').where({ id }).update({ revoked_at: trx.fn.now() });
const revokeFamily = (trx, familyId) =>
  (trx || db)('refresh_tokens').where({ family_id: familyId }).whereNull('revoked_at').update({ revoked_at: db.fn.now() });
const revokeAllForUser = (trx, userId) =>
  (trx || db)('refresh_tokens').where({ user_id: userId }).whereNull('revoked_at').update({ revoked_at: db.fn.now() });
const findRefreshByHash = (hash) => db('refresh_tokens').where({ token_hash: hash }).first();

// ---- email tokens (verify / reset) ----
async function createEmailToken(trx, row) {
  await trx('email_tokens').where({ user_id: row.user_id, type: row.type }).whereNull('used_at').del();
  await trx('email_tokens').insert(row);
}
const findEmailToken = (trx, hash, type) =>
  trx('email_tokens').where({ token_hash: hash, type }).whereNull('used_at').forUpdate().first();
const markEmailTokenUsed = (trx, id) => trx('email_tokens').where({ id }).update({ used_at: trx.fn.now() });

module.exports = {
  insertRefresh,
  findRefreshForUpdate,
  revokeRefresh,
  revokeFamily,
  revokeAllForUser,
  findRefreshByHash,
  createEmailToken,
  findEmailToken,
  markEmailTokenUsed,
};
