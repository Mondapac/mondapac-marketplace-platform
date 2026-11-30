-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The order reference, step 5 of 5. VALIDATE scans under SHARE UPDATE EXCLUSIVE (reads and writes
-- go on). SET NOT NULL then takes ACCESS EXCLUSIVE only for a moment: the validated NOT NULL CHECK
-- proves the column has no null, so PostgreSQL skips its own scan. The helper CHECKs go after.
ALTER TABLE "ordering"."orders" VALIDATE CONSTRAINT "orders_reference_check";
ALTER TABLE "ordering"."orders" VALIDATE CONSTRAINT "orders_reference_not_null";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_position_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_position_not_null";
ALTER TABLE "ordering"."orders" ALTER COLUMN "reference" SET NOT NULL;
ALTER TABLE "ordering"."seller_orders" ALTER COLUMN "position" SET NOT NULL;
ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_reference_not_null";
ALTER TABLE "ordering"."seller_orders" DROP CONSTRAINT "seller_orders_position_not_null";
