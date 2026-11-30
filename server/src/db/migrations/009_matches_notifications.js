const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '009_matches_notifications.sql');
exports.down = (knex) => dropTables(knex, ['notifications', 'matches']);
