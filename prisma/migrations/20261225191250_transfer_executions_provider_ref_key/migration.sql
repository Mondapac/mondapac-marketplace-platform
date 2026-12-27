-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. One Stripe transfer belongs to one row of ours, and the nightly money check finds the
-- row by it (accounting 1.3; docs/design/data/commission-payouts.md 3.3b). CONCURRENTLY: the table
-- holds rows, so the build takes no write lock; it is the only DDL of its file because it cannot run
-- inside a transaction. If two rows name the same transfer the build fails: that is a fault in the
-- books to look at, not to delete. If it stops half way it leaves an INVALID index: drop it (down.sql),
-- run `prisma migrate resolve --rolled-back 20261225191250_transfer_executions_provider_ref_key`, then deploy again.
CREATE UNIQUE INDEX CONCURRENTLY "transfer_executions_market_id_provider_transfer_ref_key" ON "payments"."transfer_executions" ("market_id", "provider_transfer_ref") WHERE "provider_transfer_ref" IS NOT NULL;
