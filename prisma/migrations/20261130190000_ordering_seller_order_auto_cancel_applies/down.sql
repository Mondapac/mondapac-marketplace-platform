-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261130190000_ordering_seller_order_auto_cancel_applies. Dropping the column drops its
-- CHECKs and its column grant; the automatic cancels then read every accepted order again.
ALTER TABLE "ordering"."seller_orders"
  DROP COLUMN "auto_cancel_applies";
