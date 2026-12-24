-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateIndex. The Market's delivered seller orders by time, walked in pages by the buyer club's
-- backfill and daily compare (ordering.delivered-paid-goods). Partial: an order not delivered yet is
-- not in it. CONCURRENTLY: ordering.seller_orders holds rows, so the build takes no write lock; it
-- is alone in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "seller_orders_market_id_delivered_at_id_idx" ON "ordering"."seller_orders" ("market_id", "delivered_at", "id") WHERE "delivered_at" IS NOT NULL;
