// Cross-instance lock for scheduled jobs, built on MySQL's GET_LOCK. The lock belongs to a database SESSION, so it is
// taken and released on one dedicated pooled connection (a transaction that runs no statements besides the lock calls),
// while the job itself uses the rest of the pool. If the process dies the connection closes and the lock is released.
const { db } = require('../db/knex');
const { env } = require('../config/env');
const logger = require('../utils/logger');

// Server-wide namespace: include the database name so two apps sharing one MySQL server do not block each other.
const lockName = (name) => `lf:${env.DB_NAME_EFFECTIVE}:${name}`.slice(0, 64); // MySQL limit: 64 characters

async function withDbLock(name, fn) {
  return db.transaction(async (trx) => {
    const [rows] = await trx.raw('SELECT GET_LOCK(?, 0) AS got', [lockName(name)]);
    if (Number(rows[0].got) !== 1) return { skipped: true };
    try {
      return { skipped: false, value: await fn() };
    } finally {
      try {
        await trx.raw('SELECT RELEASE_LOCK(?)', [lockName(name)]);
      } catch (err) {
        logger.error({ err: err.message, job: name }, 'could not release the job lock'); // it is released when the session ends
      }
    }
  });
}

module.exports = { withDbLock, lockName };
