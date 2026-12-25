-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The Marketing cost card (marketing plan PR 3.6) sums the ledger rows of a period whose
-- commission a reward lowered: partial, so it holds those rows only. CONCURRENTLY: the ledger holds
-- rows, so the build takes no write lock; it is alone in its file because it cannot run inside a
-- transaction. No row has a reward before the first one is given.
CREATE INDEX CONCURRENTLY "ledger_entries_market_id_occurred_at_reward_idx" ON "commission_payouts"."ledger_entries" ("market_id", "occurred_at") WHERE "reward_amount" IS NOT NULL;
