-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261129230000_ordering_order_reference. Dropping a column drops its CHECKs (the unique
-- indexes have their own migrations, reversed before this one). The references are lost; the
-- storefront then shows the old derived reference again.
ALTER TABLE "ordering"."seller_orders" DROP COLUMN "position";
ALTER TABLE "ordering"."orders" DROP COLUMN "reference";
