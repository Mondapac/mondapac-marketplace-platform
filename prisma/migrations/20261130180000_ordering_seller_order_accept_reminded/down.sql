SET lock_timeout = '5s';

ALTER TABLE "ordering"."seller_orders"
  DROP CONSTRAINT "seller_orders_accept_reminded_check";
ALTER TABLE "ordering"."seller_orders"
  DROP COLUMN "accept_reminded_at";
