CREATE TABLE item_images (
  id CHAR(36) NOT NULL,
  item_id CHAR(36) NOT NULL,
  path_public VARCHAR(255) NULL,
  path_private VARCHAR(255) NOT NULL,
  is_public BOOLEAN NOT NULL DEFAULT 0,
  phash VARCHAR(32) NULL,
  embedding JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_item_images_item (item_id),
  KEY idx_item_images_phash (phash),
  CONSTRAINT fk_item_images_item FOREIGN KEY (item_id) REFERENCES items (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Verification questions set by the FINDER. Expected answers are AES-256-GCM encrypted (iv|tag|ciphertext).
CREATE TABLE verification_questions (
  id CHAR(36) NOT NULL,
  item_id CHAR(36) NOT NULL,
  question TEXT NOT NULL,
  answer_type ENUM('exact','choice','free_text') NOT NULL,
  expected_answer_enc VARBINARY(1024) NULL,
  choices_json JSON NULL,
  weight TINYINT NOT NULL DEFAULT 1,
  position TINYINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_vq_item_position (item_id, position),
  CONSTRAINT fk_vq_item FOREIGN KEY (item_id) REFERENCES items (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
