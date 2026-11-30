const { runSqlFile } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '014_item_expiry_reminder.sql');
exports.down = async (knex) => {
  if (await knex.schema.hasColumn('items', 'expiry_reminded_at')) await knex.schema.alterTable('items', (t) => t.dropColumn('expiry_reminded_at'));
};
