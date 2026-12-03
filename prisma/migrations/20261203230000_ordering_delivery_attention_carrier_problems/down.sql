-- Reverses 20261203230000_ordering_delivery_attention_carrier_problems. The new reasons go back to
-- the closest older one: an admin still follows the seller order up.
UPDATE "ordering"."seller_orders" SET "delivery_attention" = 'carrier-unknown'
  WHERE "delivery_attention" IN ('carrier-exception', 'carrier-cancelled');
ALTER TABLE "ordering"."seller_orders" DROP CONSTRAINT "seller_orders_delivery_attention_check";
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_delivery_attention_check" CHECK ("delivery_attention" IS NULL OR "delivery_attention" IN ('no-carrier', 'carrier-unknown', 'cancel-unknown')) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_delivery_attention_check";
