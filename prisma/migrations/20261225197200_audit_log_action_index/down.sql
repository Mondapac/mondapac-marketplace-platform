-- Reverses 20261225197200_audit_log_action_index. One statement, alone in its file: DROP INDEX CONCURRENTLY
-- cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY IF EXISTS "platform"."audit_log_market_id_action_occurred_at_id_idx";
