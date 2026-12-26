-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261225188800_ordering_platform_discount_tax. The recorded rules are lost.
ALTER TABLE "ordering"."orders"
  DROP CONSTRAINT "orders_platform_discount_tax_check",
  DROP COLUMN "platform_discount_tax";
