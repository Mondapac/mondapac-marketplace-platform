-- Reverses 20261225188800_ordering_platform_discount_tax. Refused once an order holds the rule its tax was
-- worked out under: that is part of its tax record.
SET lock_timeout = '5s';

BEGIN;
LOCK TABLE "ordering"."orders" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ordering"."orders" WHERE "platform_discount_tax" IS NOT NULL) THEN
    RAISE EXCEPTION 'ordering.orders: platform_discount_tax is in use; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "ordering"."orders"
  DROP CONSTRAINT "orders_platform_discount_tax_check",
  DROP COLUMN "platform_discount_tax";
COMMIT;
