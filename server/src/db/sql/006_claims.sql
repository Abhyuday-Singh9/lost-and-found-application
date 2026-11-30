CREATE TABLE claims (
  id CHAR(36) NOT NULL,
  item_id CHAR(36) NOT NULL,
  claimant_id CHAR(36) NOT NULL,
  status ENUM('submitted','auto_failed','under_review','chat_open','approved','rejected','handover_pending','completed','cancelled','expired','disputed') NOT NULL DEFAULT 'submitted',
  auto_score DECIMAL(5,2) NULL,
  final_decision_reason VARCHAR(255) NULL,
  attempt_no INT NOT NULL DEFAULT 1,
  lost_item_id CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_claims_attempt (item_id, claimant_id, attempt_no),
  KEY idx_claims_claimant (claimant_id),
  KEY idx_claims_status (status, updated_at),
  CONSTRAINT fk_claims_item FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_claims_claimant FOREIGN KEY (claimant_id) REFERENCES users (id),
  CONSTRAINT fk_claims_lost_item FOREIGN KEY (lost_item_id) REFERENCES items (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Claimant answers are encrypted at rest (AES-256-GCM); answer_hash is a keyed HMAC used only to spot
-- identical answers from different accounts.
CREATE TABLE claim_answers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  claim_id CHAR(36) NOT NULL,
  question_id CHAR(36) NOT NULL,
  answer_enc VARBINARY(2048) NOT NULL,
  answer_hash CHAR(64) NOT NULL,
  auto_match BOOLEAN NULL,
  finder_mark ENUM('correct','wrong','unsure') NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_claim_answer (claim_id, question_id),
  CONSTRAINT fk_ca_claim FOREIGN KEY (claim_id) REFERENCES claims (id) ON DELETE CASCADE,
  CONSTRAINT fk_ca_question FOREIGN KEY (question_id) REFERENCES verification_questions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
