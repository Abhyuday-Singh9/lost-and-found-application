const { runSqlFile, dropTables } = require('../sqlRunner');

exports.up = (knex) => runSqlFile(knex, '010_history_reports_audit.sql');
exports.down = (knex) => dropTables(knex, ['audit_logs', 'reports', 'item_status_history']);
