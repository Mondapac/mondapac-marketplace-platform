-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Delivery cost report PR 1.1: why the delivery of this seller order was discounted, frozen at
-- placement. Null without a delivery discount, and on orders placed before this column existed
-- (the report shows those as "Not recorded"); nothing is backfilled. Adding a nullable column
-- without a default is a catalogue change only (no rewrite).
ALTER TABLE "ordering"."seller_orders"
  ADD COLUMN "free_delivery_reason" TEXT;

-- Hand-written. A new source of free delivery (a membership) replaces this CHECK with a longer list.
-- NOT VALID, then VALIDATE: every existing row holds null and passes. Both run in this file's
-- transaction, so the scan is still under the lock of the ADD (accepted while the table is small).
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_free_delivery_reason_check" CHECK (
    "free_delivery_reason" IS NULL
    OR ("free_delivery_reason" IN ('threshold', 'offer', 'both') AND "shipping_discount_amount" > 0)
  ) NOT VALID;
ALTER TABLE "ordering"."seller_orders"
  VALIDATE CONSTRAINT "seller_orders_free_delivery_reason_check";

-- No grant: the column is written only by the insert, which the app role already holds, and never
-- changes afterwards.
