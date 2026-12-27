-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The nightly money check reads the payouts whose money moved in one day
-- (accounting 1.3; docs/design/data/commission-payouts.md 3.3b). CONCURRENTLY: the table holds rows,
-- so the build takes no write lock; it is the only DDL of its file because it cannot run inside a
-- transaction. If the build stops half way it leaves an INVALID index: drop it (down.sql), run
-- `prisma migrate resolve --rolled-back 20261225191210_payout_postings_posted_at_index`, then deploy again.
CREATE INDEX CONCURRENTLY "payout_postings_market_id_posted_at_payout_id_idx" ON "commission_payouts"."payout_postings" ("market_id", "posted_at", "payout_id");
