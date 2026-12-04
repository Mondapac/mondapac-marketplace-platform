-- Admin Fleet board (Fulfilment phase 5): per fleet "Median booked -> delivered" needs the time the
-- parcel was picked up and the time it was delivered. A booking so far has only its creation and its
-- last change. Both are set once by the booking's progress (shipping), never by another module.
ALTER TABLE "shipping"."carrier_bookings"
  ADD COLUMN "picked_up_at" TIMESTAMPTZ(6),
  ADD COLUMN "delivered_at" TIMESTAMPTZ(6);
GRANT UPDATE ("picked_up_at", "delivered_at") ON TABLE "shipping"."carrier_bookings" TO "mondapac_app";

-- Backfill: a booking that is final as delivered was last changed when it was delivered, and one that
-- is on the way was last changed when it was picked up (progress only moves forward, and webhooks
-- of the same status change nothing). Older bookings are as exact as their last change.
UPDATE "shipping"."carrier_bookings" SET "delivered_at" = "updated_at" WHERE "progress" = 'delivered';
UPDATE "shipping"."carrier_bookings" SET "picked_up_at" = "updated_at" WHERE "progress" = 'picked-up';

ALTER TABLE "shipping"."carrier_bookings"
  ADD CONSTRAINT "carrier_bookings_delivered_at_check"
  CHECK (("delivered_at" IS NULL OR "progress" = 'delivered') AND ("picked_up_at" IS NULL OR "progress" IN ('picked-up', 'delivered', 'exception')));
