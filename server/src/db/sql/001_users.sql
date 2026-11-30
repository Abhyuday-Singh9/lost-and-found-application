-- users: real identity lives here; only 'alias' is ever shown to other users
CREATE TABLE users (
  id CHAR(36) NOT NULL,
  alias VARCHAR(20) NOT NULL,
  email VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(120) NULL,
  phone VARCHAR(20) NULL,
  role ENUM('user','moderator','admin') NOT NULL DEFAULT 'user',
  email_verified_at DATETIME NULL,
  trust_score INT NOT NULL DEFAULT 50,
  status ENUM('active','suspended','banned','deleted') NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_alias (alias),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
