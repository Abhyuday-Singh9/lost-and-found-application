ALTER TABLE claims
  ADD COLUMN answers_purged_at DATETIME NULL,
  ADD INDEX idx_claims_claimant_status (claimant_id, status, created_at),
  ADD INDEX idx_claims_answer_retention (status, answers_purged_at, updated_at);

ALTER TABLE claim_answers
  ADD INDEX idx_claim_answers_hash (question_id, answer_hash, claim_id);
