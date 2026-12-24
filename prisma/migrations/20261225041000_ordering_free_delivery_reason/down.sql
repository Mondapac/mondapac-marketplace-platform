-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261225041000_ordering_free_delivery_reason. The recorded reasons are lost.
ALTER TABLE "ordering"."seller_orders"
  DROP CONSTRAINT "seller_orders_free_delivery_reason_check",
  DROP COLUMN "free_delivery_reason";
