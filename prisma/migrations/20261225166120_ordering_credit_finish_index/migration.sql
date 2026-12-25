-- The queue of `ordering.finish-credit-orders`: only orders with store credit that wait for their
-- payment to be finished (columns of 20261225166100). Partial and CONCURRENTLY, alone in its file,
-- as the other indexes of orders.
CREATE INDEX CONCURRENTLY "orders_market_id_credit_finish_at_id_idx" ON "ordering"."orders" ("market_id", "credit_finish_at", "id")
  WHERE "status" = 'pending-payment' AND "credit_finish_at" IS NOT NULL;
