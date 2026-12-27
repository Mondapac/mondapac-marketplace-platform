-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The rule an order's tax was worked out under when the platform pays a discount on its goods
-- (ADR-0073, addendum of 26 Dec 2026), frozen at placement: a later change of the rule counts for new
-- orders only. Null without such a discount, and on every order placed before this column; nothing is
-- backfilled. Adding a nullable column without a default is a catalogue change only (no rewrite).
ALTER TABLE "ordering"."orders" ADD COLUMN "platform_discount_tax" TEXT;

-- Hand-written. NOT VALID: every existing row holds null and new rows are checked at once. The next
-- migration validates it without holding the lock of the ADD.
ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_platform_discount_tax_check" CHECK (
    "platform_discount_tax" IN ('does-not-reduce', 'reduces')
  ) NOT VALID;

-- No grant: the column is written only by the insert, which the app role already holds, and never
-- changes afterwards.
