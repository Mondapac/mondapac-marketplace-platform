-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The admin Activity list by seller: rows that name the seller in their before side
-- (docs/design/data/platform.md 11.7). CONCURRENTLY: the table holds rows, so the build
-- takes no write lock; it is the only DDL of its file because it cannot run inside a transaction.
-- It also waits for older transactions, and the lock_timeout covers that wait: run no backup or long
-- job during this deployment.
-- If the build stops half way it leaves an INVALID index: drop it (down.sql), run
-- `prisma migrate resolve --rolled-back 20261225197230_audit_log_before_seller_index`, then deploy again.
CREATE INDEX CONCURRENTLY "audit_log_market_id_before_seller_id_occurred_at_id_idx" ON "platform"."audit_log" ("market_id", (("before" ->> 'sellerId')), "occurred_at", "id") WHERE ("before" ->> 'sellerId') IS NOT NULL;
