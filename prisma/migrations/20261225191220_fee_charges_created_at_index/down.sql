-- Reverses 20261225191220_fee_charges_created_at_index. One statement, alone in its file: DROP INDEX CONCURRENTLY
-- cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "payments"."fee_charges_market_id_provider_created_at_id_idx";
