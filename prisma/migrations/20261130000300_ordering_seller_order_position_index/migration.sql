-- The order reference, step 4 of 5. One seller order per position in its order, so each seller
-- order's reference (MP-XXXX-XXXX-2) is unique. CONCURRENTLY: ordering.seller_orders holds rows and
-- the API keeps writing, so the build takes no write lock; it is alone in its file because it
-- cannot run inside a transaction.
CREATE UNIQUE INDEX CONCURRENTLY "seller_orders_market_id_order_id_position_key" ON "ordering"."seller_orders" ("market_id", "order_id", "position");
