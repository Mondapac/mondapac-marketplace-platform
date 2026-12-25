-- Reverses 20261225185500_commission_reward_cost_index. One statement, alone in its file: DROP INDEX
-- CONCURRENTLY cannot run inside a transaction block, so there is no SET lock_timeout here.
DROP INDEX CONCURRENTLY "commission_payouts"."ledger_entries_market_id_occurred_at_reward_idx";
