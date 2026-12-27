-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The nightly money check reads the transfers that were executed in one day
-- (accounting 1.3; docs/design/data/commission-payouts.md 3.3b). CONCURRENTLY: the table holds rows,
-- so the build takes no write lock; it is the only DDL of its file because it cannot run inside a
-- transaction. If the build stops half way it leaves an INVALID index: drop it (down.sql), run
-- `prisma migrate resolve --rolled-back 20261225191230_transfer_executions_executed_at_index`, then deploy again.
CREATE INDEX CONCURRENTLY "transfer_executions_market_id_executed_at_id_idx" ON "payments"."transfer_executions" ("market_id", "executed_at", "id") WHERE "executed_at" IS NOT NULL;
