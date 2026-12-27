-- Reverses 20261225190313_ordering_commission_tax. Roll the code back first: its inserts name these columns.
-- Refused once an order froze a rate: what its sellers owe on the commission cannot be worked out again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "ordering"."orders" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "ordering"."orders" WHERE "commission_tax_rate_bps" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'ordering.orders: an order froze a commission tax; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_commission_tax_check";
ALTER TABLE "ordering"."orders"
  DROP COLUMN "commission_tax_method",
  DROP COLUMN "commission_tax_rate_bps";

COMMIT;
