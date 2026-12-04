-- Shipments, "Cost over cap" (Mojtaba): the chip, its count and its filter read the seller orders that
-- have the flag, which are few. The partial index holds only those. CONCURRENTLY: the API keeps
-- writing ordering.seller_orders, so the build takes no write lock; alone in its file because it
-- cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "seller_orders_market_id_fallback_over_cap_idx" ON "ordering"."seller_orders" ("market_id", "paid_at")
  WHERE "fallback_over_cap_at" IS NOT NULL;
