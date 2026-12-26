-- The dashboard's "Orders in progress" (shipped): paid parts on their way. Partial: a part leaves the
-- index when it is delivered. CONCURRENTLY: the API keeps writing ordering.seller_orders, so the
-- build takes no write lock; alone in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "seller_orders_market_id_shipped_idx" ON "ordering"."seller_orders" ("market_id", "order_id")
  WHERE "fulfilment" = 'shipped' AND "paid_at" IS NOT NULL;
