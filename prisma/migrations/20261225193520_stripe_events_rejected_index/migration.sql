-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The view Refused of the admin list of Stripe events
-- (accounting 1.5; docs/design/domain/payments.md 4.14). CONCURRENTLY: the table holds rows, so the build
-- takes no write lock; it is the only DDL of its file because it cannot run inside a transaction.
-- If the build stops half way it leaves an INVALID index: drop it (down.sql), run
-- `prisma migrate resolve --rolled-back 20261225193520_stripe_events_rejected_index`, then deploy again.
CREATE INDEX CONCURRENTLY "stripe_events_market_id_received_at_rejected_idx" ON "payments"."stripe_events" ("market_id", "received_at", "event_id") WHERE "outcome" = 'rejected';
