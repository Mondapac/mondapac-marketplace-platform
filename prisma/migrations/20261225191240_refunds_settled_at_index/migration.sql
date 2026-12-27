-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The nightly money check reads the refunds that ended in one day
-- (accounting 1.3; docs/design/data/commission-payouts.md 3.3b). CONCURRENTLY: the table holds rows,
-- so the build takes no write lock; it is the only DDL of its file because it cannot run inside a
-- transaction. If the build stops half way it leaves an INVALID index: drop it (down.sql), run
-- `prisma migrate resolve --rolled-back 20261225191240_refunds_settled_at_index`, then deploy again.
CREATE INDEX CONCURRENTLY "refunds_market_id_settled_at_id_succeeded_idx" ON "ordering"."refunds" ("market_id", "settled_at", "id") WHERE "state" = 'succeeded';
