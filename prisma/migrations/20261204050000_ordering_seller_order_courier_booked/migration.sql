-- Shipments, courier tabs (Fulfilment phase 5): "Waiting for courier" (a part that is ready for a
-- courier but has none booked) and "Courier booked" (a booking exists, the courier has not picked it
-- up) need to know whether a booking exists. The booking lives in `shipping`, which `ordering` never
-- reads, so ordering keeps the one fact it learns itself: when shipping answered `booked` to its
-- booking command. Set once by `ordering` (carrier-flow); a refused, unknown or absent booking leaves
-- it null. A separate column, not a `delivery_attention` value: it is not a problem.
ALTER TABLE "ordering"."seller_orders" ADD COLUMN "courier_booked_at" TIMESTAMPTZ(6);
GRANT UPDATE ("courier_booked_at") ON TABLE "ordering"."seller_orders" TO "mondapac_app";

-- Backfill (one time, as the migration owner): the parts already booked when this ships. The
-- booking's creation time is when the carrier confirmed it. Application code never reads `shipping`
-- tables; only this statement does.
UPDATE "ordering"."seller_orders" AS so
   SET "courier_booked_at" = cb."created_at"
  FROM "shipping"."carrier_bookings" AS cb
 WHERE cb."market_id" = so."market_id"
   AND cb."seller_order_id" = so."id"
   AND so."courier_booked_at" IS NULL;
