-- Per-user notification channel settings. A missing row means the defaults (in-app on, email on, no quiet hours).
-- Quiet hours apply to the email fallback only; the in-app inbox is always available.
CREATE TABLE notification_preferences (
  user_id CHAR(36) NOT NULL,
  in_app BOOLEAN NOT NULL DEFAULT 1,
  email BOOLEAN NOT NULL DEFAULT 1,
  quiet_start CHAR(5) NULL,
  quiet_end CHAR(5) NULL,
  timezone VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_notif_prefs_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
