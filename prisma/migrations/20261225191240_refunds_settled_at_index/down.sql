-- Reverses 20261225191240_refunds_settled_at_index. One statement, alone in its file: DROP INDEX CONCURRENTLY
-- cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "ordering"."refunds_market_id_settled_at_id_succeeded_idx";
