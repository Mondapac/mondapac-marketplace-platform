-- ADR-0064 decision 6: the ready deadline job (`ordering.cancel-unready-orders`, every five minutes)
-- reads the accepted seller orders that are not ready whose stored
-- deadline has passed, oldest deadline first. The partial index holds only the open ones, so it stays
-- small. CONCURRENTLY: the API keeps writing ordering.seller_orders, so the build takes no write lock;
-- alone in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "seller_orders_market_id_ready_deadline_open_idx" ON "ordering"."seller_orders" ("market_id", "ready_deadline_at")
  WHERE "ready_deadline_at" IS NOT NULL AND "ready_at" IS NULL
    AND "cancelled_at" IS NULL AND "fulfilment" = 'to-ship';
