// Upgrades databases created before claimant answers were encrypted:
//   claim_answers.answer_text (plaintext)  ->  answer_enc (AES-256-GCM) + answer_hash (keyed HMAC)
// Fresh databases already have the new columns (006_claims.sql), so this is a no-op for them.
const { encrypt, hmacAnswer } = require('../../utils/crypto');

exports.up = async (knex) => {
  if (!(await knex.schema.hasColumn('claim_answers', 'answer_text'))) return;
  if (!(await knex.schema.hasColumn('claim_answers', 'answer_enc'))) {
    await knex.raw(
      'ALTER TABLE claim_answers ADD COLUMN answer_enc VARBINARY(2048) NULL AFTER question_id, ' +
        'ADD COLUMN answer_hash CHAR(64) NULL AFTER answer_enc',
    );
  }
  const rows = await knex('claim_answers').whereNotNull('answer_text').select('id', 'question_id', 'answer_text');
  for (const r of rows) {
    await knex('claim_answers')
      .where({ id: r.id })
      .update({ answer_enc: encrypt(r.answer_text), answer_hash: hmacAnswer(r.question_id, r.answer_text) });
  }
  await knex.raw('ALTER TABLE claim_answers DROP COLUMN answer_text');
  await knex.raw('ALTER TABLE claim_answers MODIFY answer_enc VARBINARY(2048) NOT NULL, MODIFY answer_hash CHAR(64) NOT NULL');
};

// Irreversible on purpose: restoring plaintext answers would undo the protection.
exports.down = async () => {};
