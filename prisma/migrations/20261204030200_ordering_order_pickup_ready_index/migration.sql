-- Admin Orders list, Pickup waiting queue: orders by their oldest ready pickup part (the derived
-- column of 20261204030000), then id. Partial and CONCURRENTLY, alone in its file, as the index
-- before it.
CREATE INDEX CONCURRENTLY "orders_market_id_oldest_pickup_ready_at_id_idx" ON "ordering"."orders" ("market_id", "oldest_pickup_ready_at", "id")
  WHERE "oldest_pickup_ready_at" IS NOT NULL;
