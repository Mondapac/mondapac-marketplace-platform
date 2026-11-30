-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261130140000_ordering_seller_order_accept_target. Dropping the column drops its CHECK
-- and its column grant.
ALTER TABLE "ordering"."seller_orders"
  DROP COLUMN "accept_target_at";
