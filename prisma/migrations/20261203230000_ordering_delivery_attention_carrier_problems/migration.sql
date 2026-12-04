-- Hand-written: two more platform-attention reasons of a seller order, set from the carrier's own
-- progress. `carrier-exception`: the delivery failed or the parcel is returning or returned;
-- `carrier-cancelled`: the fleet cancelled the booking. A later delivery clears them.
ALTER TABLE "ordering"."seller_orders" DROP CONSTRAINT "seller_orders_delivery_attention_check";
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_delivery_attention_check" CHECK ("delivery_attention" IS NULL OR "delivery_attention" IN ('no-carrier', 'carrier-unknown', 'cancel-unknown', 'carrier-exception', 'carrier-cancelled')) NOT VALID;
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_delivery_attention_check";
