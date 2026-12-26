SET lock_timeout = '5s';
-- Roll the code back first: its inserts name these columns. The frozen registration of the orders
-- placed since is lost.
ALTER TABLE "ordering"."seller_orders" DROP CONSTRAINT "seller_orders_registration_check";
ALTER TABLE "ordering"."seller_orders"
  DROP COLUMN "registration_period_id",
  DROP COLUMN "seller_registered";
