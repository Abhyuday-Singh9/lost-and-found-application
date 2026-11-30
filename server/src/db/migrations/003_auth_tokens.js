const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '003_auth_tokens.sql');
exports.down = (knex) => dropTables(knex, ['email_tokens', 'refresh_tokens']);
