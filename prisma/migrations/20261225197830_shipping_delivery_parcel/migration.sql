-- The parcel a delivery was priced for (weight, size, temperature, dangerous-goods classes):
-- shipping.delivery_quotes.parcel, so a price is reused only for the same goods, and
-- ordering.seller_orders.delivery_parcel, so the courier is booked for the parcel that was priced.
-- Both nullable, no backfill: older rows keep the Market's default parcel. The table grants cover
-- them (INSERT and SELECT); neither is ever updated.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "shipping"."delivery_quotes" ADD COLUMN "parcel" JSONB;
ALTER TABLE "ordering"."seller_orders" ADD COLUMN "delivery_parcel" JSONB;

-- NOT VALID, then checked without blocking writers: every existing value is NULL.
ALTER TABLE "shipping"."delivery_quotes" ADD CONSTRAINT "delivery_quotes_parcel_check"
  CHECK ("parcel" IS NULL OR jsonb_typeof("parcel") = 'object') NOT VALID;
ALTER TABLE "ordering"."seller_orders" ADD CONSTRAINT "seller_orders_delivery_parcel_check"
  CHECK ("delivery_parcel" IS NULL
    OR (jsonb_typeof("delivery_parcel") = 'object' AND "delivery_quote_id" IS NOT NULL)) NOT VALID;
ALTER TABLE "shipping"."delivery_quotes" VALIDATE CONSTRAINT "delivery_quotes_parcel_check";
ALTER TABLE "ordering"."seller_orders" VALIDATE CONSTRAINT "seller_orders_delivery_parcel_check";
