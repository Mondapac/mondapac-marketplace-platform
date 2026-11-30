-- Seller accept flow, phase 2, part B2: the pickup deadline job (`ordering.cancel-uncollected-pickups`,
-- every five minutes) reads the ready pickup seller orders still waiting for their buyer (to ship,
-- not cancelled), oldest ready mark first (Mojtaba). The partial index holds only those, so it stays
-- small; the existing (market_id, seller_id, ready_at) index cannot serve a Market-wide range on
-- ready_at. CONCURRENTLY: the API keeps writing ordering.seller_orders, so the build takes no write
-- lock; alone in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "seller_orders_market_id_pickup_ready_open_idx" ON "ordering"."seller_orders" ("market_id", "ready_at")
  WHERE "delivery_method" = 'pickup' AND "ready_at" IS NOT NULL
    AND "cancelled_at" IS NULL AND "fulfilment" = 'to-ship';
