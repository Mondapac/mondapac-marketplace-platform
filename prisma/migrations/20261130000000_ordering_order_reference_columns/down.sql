-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261130000000_ordering_order_reference_columns. Dropping a column drops its CHECKs and
-- its default; the trigger goes before its function. The references are lost; the storefront then
-- shows the old derived reference again.
DROP TRIGGER "seller_orders_default_position" ON "ordering"."seller_orders";
ALTER TABLE "ordering"."seller_orders" DROP COLUMN "position";
ALTER TABLE "ordering"."orders" DROP COLUMN "reference";
DROP FUNCTION "ordering"."seller_orders_default_position"();
DROP FUNCTION "ordering"."new_order_reference"();
