-- Reverses 20261225188700_dispute_cases_order_index. One statement, alone in its file: DROP INDEX
-- CONCURRENTLY cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "commission_payouts"."dispute_cases_market_id_order_id_idx";
