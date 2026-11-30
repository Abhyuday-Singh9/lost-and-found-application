-- Phase 7: the handover flow needs a few more columns on `handovers`.
--   code_nonce      random per issue; the claimant's code is derived from (server key, claim id, nonce), so the
--                   plain code is never stored (only code_hash, a keyed hash) yet can be shown again to the claimant
--   issued_at       when the current code was issued
--   reissue_count   how many times the finder re-issued the code (capped)
--   claimant_rating 1-5 rating of the finder alias, set once by the claimant (feeds users.trust_score)
--   rated_at        when that rating was given
ALTER TABLE handovers
  ADD COLUMN code_nonce CHAR(32) NOT NULL DEFAULT '' AFTER code_hash,
  ADD COLUMN issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER code_nonce,
  ADD COLUMN reissue_count INT NOT NULL DEFAULT 0 AFTER attempts,
  ADD COLUMN claimant_rating TINYINT NULL AFTER finder_confirmed,
  ADD COLUMN rated_at DATETIME NULL AFTER claimant_rating;
