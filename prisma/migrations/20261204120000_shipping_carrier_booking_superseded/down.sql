-- Reverses 20261204120000_shipping_carrier_booking_superseded. Fails when a seller order holds
-- more than one booking (a rebook happened): the history must be dealt with first.
REVOKE UPDATE ("booked_fleet", "booked_price", "difference", "cap_minor", "over_cap", "recorded_at")
  ON TABLE "shipping"."delivery_fallbacks" FROM "mondapac_app";
DROP INDEX "shipping"."carrier_bookings_market_id_seller_order_id_idx";
DROP INDEX "shipping"."carrier_bookings_live_seller_order_key";
CREATE UNIQUE INDEX "carrier_bookings_market_id_seller_order_id_key" ON "shipping"."carrier_bookings"("market_id", "seller_order_id");
REVOKE UPDATE ("superseded_at") ON TABLE "shipping"."carrier_bookings" FROM "mondapac_app";
ALTER TABLE "shipping"."carrier_bookings" DROP COLUMN "superseded_at";
