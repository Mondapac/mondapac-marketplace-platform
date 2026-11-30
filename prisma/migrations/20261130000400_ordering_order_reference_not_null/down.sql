-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261130000400_ordering_order_reference_not_null: the columns take nulls again, under
-- the NOT VALID helper CHECKs of step 1.
ALTER TABLE "ordering"."orders" ALTER COLUMN "reference" DROP NOT NULL;
ALTER TABLE "ordering"."seller_orders" ALTER COLUMN "position" DROP NOT NULL;
ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_reference_not_null" CHECK ("reference" IS NOT NULL) NOT VALID;
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_position_not_null" CHECK ("position" IS NOT NULL) NOT VALID;
