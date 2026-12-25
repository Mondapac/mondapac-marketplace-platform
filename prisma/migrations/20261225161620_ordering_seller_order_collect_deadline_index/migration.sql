-- ADR-0064 decision 6: the pickup deadline job (`ordering.cancel-uncollected-pickups`, every five minutes)
-- reads the ready pickups nobody collected whose stored
-- deadline has passed, oldest deadline first. The partial index holds only the open ones, so it stays
-- small. CONCURRENTLY: the API keeps writing ordering.seller_orders, so the build takes no write lock;
-- alone in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "seller_orders_market_id_collect_deadline_open_idx" ON "ordering"."seller_orders" ("market_id", "collect_deadline_at")
  WHERE "collect_deadline_at" IS NOT NULL
    AND "cancelled_at" IS NULL AND "fulfilment" = 'to-ship';
