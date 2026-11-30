-- Scalable matching state, evidence-gated notification tracking, and non-identifying document subtype.
ALTER TABLE items
  ADD COLUMN match_checked_at DATETIME NULL,
  ADD COLUMN doc_subtype VARCHAR(32) NULL;

ALTER TABLE matches
  ADD COLUMN notified_at DATETIME NULL,
  ADD COLUMN notify_ok TINYINT(1) NOT NULL DEFAULT 0;

-- Existing pairs at the old notification threshold have already been announced.
UPDATE matches SET notified_at = created_at WHERE score >= 50;

-- Spread the first rematch of existing open items over the next 72 hours.
UPDATE items
   SET match_checked_at = NOW() - INTERVAL FLOOR(RAND() * 72) HOUR
 WHERE match_checked_at IS NULL AND status IN ('active', 'claim_pending');

CREATE INDEX idx_items_match_geo ON items (type, status, category_id, event_at, public_lat);
CREATE INDEX idx_items_match_check ON items (status, match_checked_at);
CREATE INDEX idx_matches_found_status ON matches (found_item_id, status);
CREATE INDEX idx_matches_list ON matches (lost_item_id, status, score);
CREATE INDEX idx_matches_notify ON matches (notify_ok, notified_at, status);
CREATE INDEX idx_matches_updated ON matches (updated_at);
