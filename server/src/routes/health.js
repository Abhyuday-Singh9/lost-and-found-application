const router = require('express').Router();
const { checkDbConnection } = require('../db/knex');

router.get('/', async (_req, res) => {
  const info = await checkDbConnection();
  if (!info.dbConnected) {
    return res.status(503).json({ status: 'degraded', dbConnected: false, mysqlVersion: null });
  }
  const status = info.mysqlOk ? 'ok' : 'unsupported_mysql';
  return res
    .status(info.mysqlOk ? 200 : 503)
    .json({ status, dbConnected: true, mysqlVersion: info.mysqlVersion, mysqlOk: info.mysqlOk, service: 'lost-and-found-api' });
});

module.exports = router;
