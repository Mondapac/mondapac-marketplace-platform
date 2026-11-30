-- The order reference, step 3 of 5. One order per reference in the Market: support, the emails and
-- the panels' search find an order by it. CONCURRENTLY: ordering.orders holds rows and the API keeps
-- writing, so the build takes no write lock; it is alone in its file because it cannot run inside a
-- transaction. Built after the backfill removed every repeat (step 2).
CREATE UNIQUE INDEX CONCURRENTLY "orders_market_id_reference_key" ON "ordering"."orders" ("market_id", "reference");
