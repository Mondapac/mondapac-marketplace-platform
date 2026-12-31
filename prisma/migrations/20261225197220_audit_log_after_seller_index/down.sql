-- Reverses 20261225197220_audit_log_after_seller_index. One statement, alone in its file: DROP INDEX CONCURRENTLY
-- cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY IF EXISTS "platform"."audit_log_market_id_after_seller_id_occurred_at_id_idx";
