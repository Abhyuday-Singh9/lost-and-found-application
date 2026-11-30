const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '004_items.sql');
exports.down = (knex) => dropTables(knex, ['items']);
