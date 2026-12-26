-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The admin Disputes list finds the cases of a seller (or of a store search) by walking the
-- Market's disputed orders in order id order, a chunk at a time, and a pasted order id or reference
-- by the order. Without it every chunk read and sorted all cases (accounting 0.6; measured in
-- docs/design/data/commission-payouts.md 6.3). CONCURRENTLY: the table holds rows, so the build takes
-- no write lock; it is the only DDL of its file because it cannot run inside a transaction.
-- If the build stops half way it leaves an INVALID index: drop it (down.sql), run
-- `prisma migrate resolve --rolled-back 20261225188505_dispute_cases_order_index`, then deploy again.
CREATE INDEX CONCURRENTLY "dispute_cases_market_id_order_id_idx" ON "commission_payouts"."dispute_cases" ("market_id", "order_id");
