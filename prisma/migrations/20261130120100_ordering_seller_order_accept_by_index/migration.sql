-- Seller accept flow, phase 2: the deadline job (`ordering.expire-unanswered-orders`, every minute)
-- reads the paid seller orders still waiting for their seller's answer whose deadline has passed,
-- oldest deadline first. The partial index holds only those waiting (a few minutes to a few hours
-- each), so it stays small however many orders the Market has. CONCURRENTLY: ordering.seller_orders
-- holds rows and the API keeps writing, so the build takes no write lock; it is alone in its file
-- because it cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "seller_orders_market_id_accept_by_open_idx" ON "ordering"."seller_orders" ("market_id", "accept_by")
  WHERE "accept_by" IS NOT NULL AND "accepted_at" IS NULL AND "cancelled_at" IS NULL;
