-- The dashboard's "Orders in progress" (awaiting acceptance, to prepare, ready, pickup waiting): paid
-- parts still to ship. Partial: a cancelled part keeps `to-ship` for ever and is left out, so the
-- index holds only today's open work. The INCLUDE columns tell the stages apart without the table.
-- CONCURRENTLY: the API keeps writing ordering.seller_orders, so the build takes no write lock; alone
-- in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "seller_orders_market_id_open_to_ship_idx" ON "ordering"."seller_orders" ("market_id", "order_id")
  INCLUDE ("accepted_at", "ready_at", "delivery_method")
  WHERE "fulfilment" = 'to-ship' AND "paid_at" IS NOT NULL AND "cancelled_at" IS NULL AND "refunded_in_full" = false;
