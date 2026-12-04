-- Rebook another courier (Fulfilment phase 6). A seller order had exactly one booking for ever. An
-- admin can now close a booking that failed or was cancelled and book another fleet, so the old
-- booking stays as history (`superseded_at` set) and only one booking per seller order is live.
-- A fleet that books once per external reference would hand the old delivery back, so the router
-- never offers a fleet that already held a booking of the seller order.
ALTER TABLE "shipping"."carrier_bookings" ADD COLUMN "superseded_at" TIMESTAMPTZ(6);
GRANT UPDATE ("superseded_at") ON TABLE "shipping"."carrier_bookings" TO "mondapac_app";

DROP INDEX "shipping"."carrier_bookings_market_id_seller_order_id_key";
CREATE UNIQUE INDEX "carrier_bookings_live_seller_order_key"
  ON "shipping"."carrier_bookings"("market_id", "seller_order_id") WHERE "superseded_at" IS NULL;
CREATE INDEX "carrier_bookings_market_id_seller_order_id_idx"
  ON "shipping"."carrier_bookings"("market_id", "seller_order_id");

-- The fallback row of a seller order is rewritten by a rebook: the booked fleet, its price and what
-- the platform absorbs change; what the buyer was charged never does.
GRANT UPDATE ("booked_fleet", "booked_price", "difference", "cap_minor", "over_cap", "recorded_at")
  ON TABLE "shipping"."delivery_fallbacks" TO "mondapac_app";
