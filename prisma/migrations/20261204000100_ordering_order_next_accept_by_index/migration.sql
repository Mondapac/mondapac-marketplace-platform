-- Admin Orders list, Awaiting acceptance queue: orders by their soonest open accept_by (the derived
-- column of 20261204000000), then id. Partial: only orders with a part awaiting its seller are
-- indexed, so it stays small. CONCURRENTLY: the API keeps writing ordering.orders, so the build
-- takes no write lock; alone in its file because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "orders_market_id_next_accept_by_id_idx" ON "ordering"."orders" ("market_id", "next_accept_by", "id")
  WHERE "next_accept_by" IS NOT NULL;
