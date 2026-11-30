async function ensureIndex(knex, table, name, columns) {
  const [rows] = await knex.raw('SHOW INDEX FROM ?? WHERE Key_name = ?', [table, name]);
  if (rows.length) return;
  const identifiers = columns.map(() => '??').join(', ');
  await knex.raw(`CREATE INDEX ?? ON ?? (${identifiers})`, [name, table, ...columns]);
}

async function dropIndex(knex, table, name) {
  const [rows] = await knex.raw('SHOW INDEX FROM ?? WHERE Key_name = ?', [table, name]);
  if (rows.length) await knex.raw('DROP INDEX ?? ON ??', [name, table]);
}

exports.up = async (knex) => {
  if (!(await knex.schema.hasColumn('claims', 'answers_purged_at'))) {
    await knex.raw('ALTER TABLE claims ADD COLUMN answers_purged_at DATETIME NULL');
  }
  await ensureIndex(knex, 'claims', 'idx_claims_claimant_status', ['claimant_id', 'status', 'created_at']);
  await ensureIndex(knex, 'claims', 'idx_claims_answer_retention', ['status', 'answers_purged_at', 'updated_at']);
  await ensureIndex(knex, 'claim_answers', 'idx_claim_answers_hash', ['question_id', 'answer_hash', 'claim_id']);
};

exports.down = async (knex) => {
  const [foreignKeys] = await knex.raw(
    `SELECT CONSTRAINT_NAME
       FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE()
        AND TABLE_NAME = 'claim_answers'
        AND CONSTRAINT_NAME = 'fk_ca_question'`,
  );
  const questionForeignKey = foreignKeys[0]?.CONSTRAINT_NAME;
  if (questionForeignKey) {
    await knex.raw('ALTER TABLE ?? DROP FOREIGN KEY ??', ['claim_answers', questionForeignKey]);
  }
  await dropIndex(knex, 'claim_answers', 'idx_claim_answers_hash');
  if (questionForeignKey) {
    await knex.raw(
      'ALTER TABLE ?? ADD CONSTRAINT ?? FOREIGN KEY (??) REFERENCES ?? (??)',
      ['claim_answers', questionForeignKey, 'question_id', 'verification_questions', 'id'],
    );
  }
  await dropIndex(knex, 'claims', 'idx_claims_answer_retention');
  await dropIndex(knex, 'claims', 'idx_claims_claimant_status');
  if (await knex.schema.hasColumn('claims', 'answers_purged_at')) {
    await knex.schema.alterTable('claims', (table) => table.dropColumn('answers_purged_at'));
  }
};
