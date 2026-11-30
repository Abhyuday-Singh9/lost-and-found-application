const { runSqlFile } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '013_handover_phase7.sql');
exports.down = async (knex) => {
  for (const col of ['rated_at', 'claimant_rating', 'reissue_count', 'issued_at', 'code_nonce']) {
    if (await knex.schema.hasColumn('handovers', col)) await knex.schema.alterTable('handovers', (t) => t.dropColumn(col));
  }
};
