-- Seller accept flow, phase 2: the ready deadline job (`ordering.cancel-unready-orders`, every five
-- minutes) reads the accepted seller orders (accepted by their seller, or at payment while the
-- acceptance step is off: one process) that are still open (not ready, not cancelled, to ship),
-- oldest acceptance first (FE-20261130-accepted-at-index, Mojtaba). The partial index holds only those, so it stays small. CONCURRENTLY: the API keeps
-- writing ordering.seller_orders, so the build takes no write lock; alone in its file because it
-- cannot run inside a transaction.
CREATE INDEX CONCURRENTLY "seller_orders_market_id_accepted_at_open_idx" ON "ordering"."seller_orders" ("market_id", "accepted_at")
  WHERE "accepted_at" IS NOT NULL AND "ready_at" IS NULL
    AND "cancelled_at" IS NULL AND "fulfilment" = 'to-ship';
