-- Reverses 20261204060000_shipping_carrier_booking_pickup_delivery_times.
ALTER TABLE "shipping"."carrier_bookings" DROP CONSTRAINT "carrier_bookings_delivered_at_check";
ALTER TABLE "shipping"."carrier_bookings" DROP COLUMN "picked_up_at", DROP COLUMN "delivered_at";
