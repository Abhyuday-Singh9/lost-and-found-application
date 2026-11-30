const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '001_users.sql');
exports.down = (knex) => dropTables(knex, ['users']);
