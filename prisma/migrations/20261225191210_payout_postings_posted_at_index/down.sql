-- Reverses 20261225191210_payout_postings_posted_at_index. One statement, alone in its file: DROP INDEX CONCURRENTLY
-- cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "commission_payouts"."payout_postings_market_id_posted_at_payout_id_idx";
