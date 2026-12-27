-- Reverses 20261225191250_transfer_executions_provider_ref_key. One statement, alone in its file: DROP INDEX CONCURRENTLY
-- cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "payments"."transfer_executions_market_id_provider_transfer_ref_key";
