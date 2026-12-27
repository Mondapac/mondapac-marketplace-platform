-- Reverses 20261225191230_transfer_executions_executed_at_index. One statement, alone in its file: DROP INDEX CONCURRENTLY
-- cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "payments"."transfer_executions_market_id_executed_at_id_idx";
