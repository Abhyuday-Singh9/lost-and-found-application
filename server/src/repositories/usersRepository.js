const { db } = require('../db/knex');
const C = require('../config/constants');

const AUTH_COLUMNS = ['id', 'alias', 'email', 'role', 'status', 'email_verified_at', 'trust_score'];

const findAuthById = (id) => db('users').where({ id }).first(AUTH_COLUMNS);
const findByEmail = (email) => db('users').where({ email }).first();
const findById = (id) => db('users').where({ id }).first();

async function insert(row) {
  await db('users').insert(row);
}

const markEmailVerified = (trx, id) =>
  trx('users').where({ id }).whereNull('email_verified_at').update({ email_verified_at: trx.fn.now() });

const updatePassword = (trx, id, hash) => trx('users').where({ id }).update({ password_hash: hash });

// Atomic and clamped in SQL, so two simultaneous adjustments can neither be lost nor leave the 0-100 range.
const adjustTrust = (trx, id, delta) =>
  trx('users').where({ id }).update({
    trust_score: trx.raw('LEAST(?, GREATEST(?, trust_score + ?))', [C.TRUST_MAX, C.TRUST_MIN, delta]),
  });

module.exports = { adjustTrust, findAuthById, findByEmail, findById, insert, markEmailVerified, updatePassword };
