-- Reverses 20261225188910_ledger_entries_recorded_index. One statement, alone in its file: DROP INDEX
-- CONCURRENTLY cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "commission_payouts"."ledger_entries_market_id_recorded_at_id_idx";
