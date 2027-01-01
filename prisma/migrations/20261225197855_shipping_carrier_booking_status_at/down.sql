-- Reverses 20261225197855_shipping_carrier_booking_status_at.
SET lock_timeout = '5s';
ALTER TABLE "shipping"."carrier_bookings" DROP COLUMN "carrier_status_at";
