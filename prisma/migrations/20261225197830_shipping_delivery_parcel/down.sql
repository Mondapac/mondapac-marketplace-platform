-- Reverses 20261225197830_shipping_delivery_parcel. The parcels of placed orders are lost: a courier
-- booked afterwards is asked for the Market's default parcel, as before.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "ordering"."seller_orders" DROP COLUMN "delivery_parcel";
ALTER TABLE "shipping"."delivery_quotes" DROP COLUMN "parcel";
