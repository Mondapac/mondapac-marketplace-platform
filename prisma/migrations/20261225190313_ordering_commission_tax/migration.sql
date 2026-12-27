-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Tax section PR 3.4 (ADR-0073 decision 7.3): the tax on Mondapac's commission, frozen when the order is
-- placed. Nullable and without a default, so no row is rewritten. Null is "no tax on the commission", also
-- on every order placed before: such an order never gets one later. No backfill. One statement, so a lock
-- time-out leaves nothing half done.
--
-- The CHECK is hand-written: both or neither, the rate under tax's own limit (at most 50 %), one of the two methods the
-- ledger knows, and only on an order that froze Mondapac as registered. Checked for every new row now; the
-- next migration validates it.
ALTER TABLE "ordering"."orders"
  ADD COLUMN "commission_tax_rate_bps" INTEGER,
  ADD COLUMN "commission_tax_method" TEXT,
  ADD CONSTRAINT "orders_commission_tax_check" CHECK (
    ("commission_tax_rate_bps" IS NULL AND "commission_tax_method" IS NULL)
    OR ("commission_tax_rate_bps" IS NOT NULL AND "commission_tax_method" IS NOT NULL
      AND "commission_tax_rate_bps" BETWEEN 0 AND 5000
      AND "commission_tax_method" IN ('on-top', 'included')
      AND "platform_registered" IS TRUE)
  ) NOT VALID;

-- No index: nothing looks one up. No grant: the columns are written only by the insert, which the app role
-- already holds, and never change afterwards.
