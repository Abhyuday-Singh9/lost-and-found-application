const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '008_handovers.sql');
exports.down = (knex) => dropTables(knex, ['handovers']);
