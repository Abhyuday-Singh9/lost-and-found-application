const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '007_chat.sql');
exports.down = (knex) => dropTables(knex, ['messages', 'conversations']);
