CREATE TABLE categories (
  id INT NOT NULL,
  name VARCHAR(60) NOT NULL,
  icon VARCHAR(30) NULL,
  is_sensitive BOOLEAN NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_categories_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO categories (id, name, icon, is_sensitive) VALUES
  (1, 'Phones', 'phone', 0),
  (2, 'Wallets', 'wallet', 0),
  (3, 'Keys', 'key', 0),
  (4, 'Bags', 'bag', 0),
  (5, 'Documents', 'document', 1),
  (6, 'Electronics', 'electronics', 0),
  (7, 'Pets', 'pet', 0),
  (8, 'Jewelry', 'jewel', 0),
  (9, 'Clothing', 'shirt', 0),
  (10, 'Other', 'box', 0);
