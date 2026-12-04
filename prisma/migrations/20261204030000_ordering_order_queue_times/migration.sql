-- Admin Orders list, phase 2 (stage chips): the two queue sorts of the list need a time per ORDER,
-- but the deadlines belong to its seller orders. Two derived columns on ordering.orders, kept by a
-- trigger on ordering.seller_orders so that every writer (accept, ready, cancel, refund, payment)
-- is covered and the API never writes them:
--   next_accept_by          soonest accept_by of the paid parts still awaiting their seller;
--   oldest_pickup_ready_at  oldest ready_at of the ready pickup parts still waiting for their buyer.
-- Both use the same part conditions as the stages `awaiting-acceptance` and `ready` (pickup) of
-- apps/api/src/modules/ordering/infrastructure/fulfilment-stage-where.ts. Their partial indexes
-- follow in the next two migrations (CONCURRENTLY, one statement each).
ALTER TABLE "ordering"."orders"
  ADD COLUMN "next_accept_by" TIMESTAMPTZ(6),
  ADD COLUMN "oldest_pickup_ready_at" TIMESTAMPTZ(6);

CREATE FUNCTION "ordering"."refresh_order_queue_times"() RETURNS trigger
  LANGUAGE plpgsql AS $fn$
DECLARE
  target uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target := OLD."order_id";
  ELSE
    target := NEW."order_id";
  END IF;
  UPDATE "ordering"."orders" AS o
     SET "next_accept_by" = q."next_accept_by",
         "oldest_pickup_ready_at" = q."oldest_pickup_ready_at"
    FROM (
      SELECT min("accept_by") FILTER (WHERE "accepted_at" IS NULL AND "ready_at" IS NULL) AS "next_accept_by",
             min("ready_at") FILTER (WHERE "delivery_method" = 'pickup' AND "ready_at" IS NOT NULL) AS "oldest_pickup_ready_at"
        FROM "ordering"."seller_orders"
       WHERE "order_id" = target
         AND "paid_at" IS NOT NULL AND "fulfilment" = 'to-ship'
         AND "cancelled_at" IS NULL AND "refunded_in_full" = false
    ) AS q
   WHERE o."id" = target
     AND (o."next_accept_by", o."oldest_pickup_ready_at")
         IS DISTINCT FROM (q."next_accept_by", q."oldest_pickup_ready_at");
  RETURN NULL;
END
$fn$;

-- The trigger runs as the writer of the seller order (the application role), which holds UPDATE on a
-- short list of orders columns: these two join it. Only the trigger writes them (a new SECURITY
-- DEFINER function would be one more entry in the privileges register for the same effect).
GRANT UPDATE ("next_accept_by", "oldest_pickup_ready_at") ON TABLE "ordering"."orders" TO "mondapac_app";

CREATE TRIGGER "seller_orders_refresh_order_queue_times"
  AFTER INSERT OR DELETE OR UPDATE OF "accept_by", "accepted_at", "ready_at", "cancelled_at",
    "refunded_in_full", "fulfilment", "paid_at", "delivery_method"
  ON "ordering"."seller_orders"
  FOR EACH ROW EXECUTE FUNCTION "ordering"."refresh_order_queue_times"();

-- Backfill: the same two aggregates for every order that has such a part today.
UPDATE "ordering"."orders" AS o
   SET "next_accept_by" = q."next_accept_by",
       "oldest_pickup_ready_at" = q."oldest_pickup_ready_at"
  FROM (
    SELECT "order_id",
           min("accept_by") FILTER (WHERE "accepted_at" IS NULL AND "ready_at" IS NULL) AS "next_accept_by",
           min("ready_at") FILTER (WHERE "delivery_method" = 'pickup' AND "ready_at" IS NOT NULL) AS "oldest_pickup_ready_at"
      FROM "ordering"."seller_orders"
     WHERE "paid_at" IS NOT NULL AND "fulfilment" = 'to-ship'
       AND "cancelled_at" IS NULL AND "refunded_in_full" = false
     GROUP BY "order_id"
  ) AS q
 WHERE o."id" = q."order_id";
