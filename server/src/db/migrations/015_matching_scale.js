async function ensureColumn(knex, table, column, definition) {
  if (!(await knex.schema.hasColumn(table, column))) {
    await knex.raw(`ALTER TABLE ?? ADD COLUMN ?? ${definition}`, [table, column]);
  }
}

async function indexColumns(knex, table, index) {
  const [rows] = await knex.raw('SHOW INDEX FROM ?? WHERE Key_name = ?', [table, index]);
  return rows.sort((a, b) => a.Seq_in_index - b.Seq_in_index).map((row) => row.Column_name);
}

async function ensureIndex(knex, table, index, columns) {
  const current = await indexColumns(knex, table, index);
  if (current.length && current.join(',') === columns.join(',')) return;
  if (current.length) await knex.raw('DROP INDEX ?? ON ??', [index, table]);
  const identifiers = columns.map(() => '??').join(', ');
  await knex.raw(`CREATE INDEX ?? ON ?? (${identifiers})`, [index, table, ...columns]);
}

exports.up = async (knex) => {
  await ensureColumn(knex, 'items', 'match_checked_at', 'DATETIME NULL');
  await ensureColumn(knex, 'items', 'doc_subtype', 'VARCHAR(32) NULL');
  await ensureColumn(knex, 'matches', 'notified_at', 'DATETIME NULL');
  await ensureColumn(knex, 'matches', 'notify_ok', 'TINYINT(1) NOT NULL DEFAULT 0');

  await knex.raw('UPDATE matches SET notified_at = created_at WHERE score >= 50 AND notified_at IS NULL');
  await knex.raw(
    "UPDATE items SET match_checked_at = NOW() - INTERVAL FLOOR(RAND() * 72) HOUR WHERE match_checked_at IS NULL AND status IN ('active', 'claim_pending')",
  );

  await ensureIndex(knex, 'items', 'idx_items_match_geo', ['type', 'status', 'category_id', 'event_at', 'public_lat']);
  await ensureIndex(knex, 'items', 'idx_items_match_check', ['status', 'match_checked_at']);
  await ensureIndex(knex, 'matches', 'idx_matches_found_status', ['found_item_id', 'status']);
  await ensureIndex(knex, 'matches', 'idx_matches_list', ['lost_item_id', 'status', 'score']);
  await ensureIndex(knex, 'matches', 'idx_matches_notify', ['notify_ok', 'notified_at', 'status']);
  await ensureIndex(knex, 'matches', 'idx_matches_updated', ['updated_at']);
};

exports.down = async (knex) => {
  for (const [table, index] of [
    ['matches', 'idx_matches_updated'],
    ['matches', 'idx_matches_notify'],
    ['matches', 'idx_matches_list'],
    ['matches', 'idx_matches_found_status'],
    ['items', 'idx_items_match_check'],
    ['items', 'idx_items_match_geo'],
  ]) {
    if ((await indexColumns(knex, table, index)).length) {
      await knex.raw('DROP INDEX ?? ON ??', [index, table]);
    }
  }
  for (const [table, column] of [
    ['matches', 'notify_ok'],
    ['matches', 'notified_at'],
    ['items', 'doc_subtype'],
    ['items', 'match_checked_at'],
  ]) {
    if (await knex.schema.hasColumn(table, column)) {
      await knex.schema.alterTable(table, (t) => t.dropColumn(column));
    }
  }
};
