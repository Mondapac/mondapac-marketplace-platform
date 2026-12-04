-- Reverses 20261204000000_ordering_order_queue_times (drop the trigger and function, then the columns).
DROP TRIGGER "seller_orders_refresh_order_queue_times" ON "ordering"."seller_orders";
DROP FUNCTION "ordering"."refresh_order_queue_times"();
ALTER TABLE "ordering"."orders"
  DROP COLUMN "next_accept_by",
  DROP COLUMN "oldest_pickup_ready_at";
