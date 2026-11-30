const fs = require('node:fs');
const path = require('node:path');

// Reads db/sql/<file> and returns its statements (the .sql files are the single source of truth;
// docs/schema.sql is generated from them by `npm run schema:build`).
function statements(file) {
  const text = fs
    .readFileSync(path.join(__dirname, 'sql', file), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  return text
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function runSqlFile(knex, file) {
  for (const stmt of statements(file)) {
    await knex.raw(stmt);
  }
}

async function dropTables(knex, tables) {
  for (const t of tables) await knex.raw('DROP TABLE IF EXISTS ??', [t]);
}

module.exports = { statements, runSqlFile, dropTables };
