SET lock_timeout = '5s';
-- Roll the code back first: its inserts name these columns. The frozen registration of the orders
-- placed since is lost.
ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_platform_registration_check";
ALTER TABLE "ordering"."orders"
  DROP COLUMN "platform_registration_period_id",
  DROP COLUMN "platform_registered";
