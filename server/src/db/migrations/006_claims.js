const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '006_claims.sql');
exports.down = (knex) => dropTables(knex, ['claim_answers', 'claims']);
