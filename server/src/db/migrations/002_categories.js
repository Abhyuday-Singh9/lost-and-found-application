const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '002_categories.sql');
exports.down = (knex) => dropTables(knex, ['categories']);
