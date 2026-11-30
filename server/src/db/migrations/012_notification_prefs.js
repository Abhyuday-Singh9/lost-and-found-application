const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '012_notification_prefs.sql');
exports.down = (knex) => dropTables(knex, ['notification_preferences']);
