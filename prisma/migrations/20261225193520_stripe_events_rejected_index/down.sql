-- Reverses 20261225193520_stripe_events_rejected_index. One statement, alone in its file: DROP INDEX CONCURRENTLY
-- cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "payments"."stripe_events_market_id_received_at_rejected_idx";
