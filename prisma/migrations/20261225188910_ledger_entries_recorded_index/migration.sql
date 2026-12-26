-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The rows of a whole Market by the time they were recorded: the preview of a commission change
-- (commission settings PR 2) and the accounting lists (accounting 2.3). CONCURRENTLY: the ledger holds rows,
-- so the build takes no write lock; it is alone in its file because it cannot run inside a transaction.
-- If the build stops half way it leaves an INVALID index: drop it (down.sql), run
-- `prisma migrate resolve --rolled-back 20261225188910_ledger_entries_recorded_index`, then deploy again.
CREATE INDEX CONCURRENTLY "ledger_entries_market_id_recorded_at_id_idx" ON "commission_payouts"."ledger_entries" ("market_id", "recorded_at" DESC, "id" DESC);
