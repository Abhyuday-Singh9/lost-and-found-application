-- Phase 8 completion: remember that the owner has been warned that a report is about to expire (one reminder per item).
ALTER TABLE items
  ADD COLUMN expiry_reminded_at DATETIME NULL AFTER expires_at;
