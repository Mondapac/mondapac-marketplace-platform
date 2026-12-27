-- Reverses 20261225190303_ordering_platform_registration. Roll the code back first: its inserts name these
-- columns. Refused once an order froze a period: the down of 20261225190300 is refused then as well, and
-- what an order was charged under cannot be worked out again after a correction.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "ordering"."orders" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "ordering"."orders" WHERE "platform_registration_period_id" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'ordering.orders: an order froze a period; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_platform_registration_check";
ALTER TABLE "ordering"."orders"
  DROP COLUMN "platform_registration_period_id",
  DROP COLUMN "platform_registered";

COMMIT;
