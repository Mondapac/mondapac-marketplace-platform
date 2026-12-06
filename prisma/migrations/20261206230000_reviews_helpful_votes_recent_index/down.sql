-- Reverses 20261206230000_reviews_helpful_votes_recent_index: the index only; no data is lost.
SET lock_timeout = '5s';

DROP INDEX "reviews"."helpful_votes_market_id_created_at_idx";
