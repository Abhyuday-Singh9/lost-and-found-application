const knex = require('knex');
const { env } = require('../config/env');

const db = knex({
  client: 'mysql2',
  connection: {
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME_EFFECTIVE,
    charset: 'utf8mb4',
    timezone: 'Z', // DATETIME values are read/written as UTC
    multipleStatements: false,
  },
  pool: {
    min: 0,
    max: 10,
    afterCreate(conn, done) {
      conn.query("SET time_zone = '+00:00'", (err) => done(err, conn));
    },
  },
  acquireConnectionTimeout: 10000,
});

async function getMysqlVersion() {
  const [rows] = await db.raw('SELECT VERSION() AS version');
  return rows[0].version;
}

function isMysql8(version) {
  if (/mariadb/i.test(version)) return false; // spatial SRID 4326 + guide require MySQL 8
  return parseInt(String(version).split('.')[0], 10) >= 8;
}

async function checkDbConnection() {
  try {
    const version = await getMysqlVersion();
    return { dbConnected: true, mysqlVersion: version, mysqlOk: isMysql8(version) };
  } catch (error) {
    return { dbConnected: false, mysqlVersion: null, mysqlOk: false, error: error.code || 'DB_ERROR' };
  }
}

async function assertMysql8() {
  const info = await checkDbConnection();
  if (!info.dbConnected) {
    throw new Error(
      `Cannot connect to MySQL at ${env.DB_HOST}:${env.DB_PORT}/${env.DB_NAME_EFFECTIVE} (${info.error}). ` +
        'Check DB_* values in .env and that the database/user exist.',
    );
  }
  if (!info.mysqlOk) {
    throw new Error(`MySQL 8.0+ is required (found ${info.mysqlVersion}).`);
  }
  return info;
}

module.exports = { db, checkDbConnection, assertMysql8, isMysql8 };
