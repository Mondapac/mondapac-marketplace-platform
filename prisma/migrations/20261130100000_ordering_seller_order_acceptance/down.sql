-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261130100000_ordering_seller_order_acceptance. Dropping a column drops its CHECKs and
-- its column grant. Seller orders then move from paid straight to ready, as before the step.
ALTER TABLE "ordering"."seller_orders"
  DROP COLUMN "accept_by",
  DROP COLUMN "accepted_at";
