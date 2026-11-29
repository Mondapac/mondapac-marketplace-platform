-- CreateIndex. One order per reference in the Market: support, the emails and the panels' search
-- find an order by it. CONCURRENTLY: ordering.orders holds rows, so the build takes no write lock;
-- it is alone in its file because it cannot run inside a transaction.
CREATE UNIQUE INDEX CONCURRENTLY "orders_market_id_reference_key" ON "ordering"."orders" ("market_id", "reference");
