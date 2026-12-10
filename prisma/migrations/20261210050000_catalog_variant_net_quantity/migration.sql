SET lock_timeout = '5s';
-- Catalog: core group plan phase 2, "Net quantity". A revision's variant row carries how much
-- product the pack holds: an amount and a unit from the kernel's list (g, kg, ml, l, each). Both are
-- NULL on every variant row stored before this migration: stored revisions are content-hashed and
-- never rewritten; the next submit sets the value when the author fills it (optional).

-- AlterTable
ALTER TABLE "catalog"."product_revision_variants" ADD COLUMN     "net_quantity_amount" DECIMAL(10,3),
ADD COLUMN     "net_quantity_unit" TEXT;

-- Hand-written check, added NOT VALID: this migration runs as one transaction and holds the
-- ACCESS EXCLUSIVE lock of ADD COLUMN to its end, so it does not scan the existing rows here. The
-- next migration (20261210050100) validates them in a transaction of its own, under a SHARE UPDATE
-- EXCLUSIVE lock that lets submits keep inserting (docs/design/data/platform.md, lock impact).
-- New rows are checked from now on either way. Both columns are set or both NULL; the amount is
-- greater than 0 and at most 1,000,000 (the column keeps three places); `each` counts whole items.
-- The IS NOT NULL tests matter: without them a half-set row makes the second branch NULL, and a
-- CHECK that yields NULL passes.
ALTER TABLE "catalog"."product_revision_variants"
  ADD CONSTRAINT "product_revision_variants_net_quantity_check"
    CHECK (
      ("net_quantity_amount" IS NULL AND "net_quantity_unit" IS NULL)
      OR (
        "net_quantity_amount" IS NOT NULL
        AND "net_quantity_unit" IS NOT NULL
        AND "net_quantity_amount" > 0
        AND "net_quantity_amount" <= 1000000
        AND "net_quantity_unit" IN ('g', 'kg', 'ml', 'l', 'each')
        AND ("net_quantity_unit" <> 'each' OR "net_quantity_amount" = trunc("net_quantity_amount"))
      )
    ) NOT VALID;

-- The table stays insert-only (INSERT, SELECT for mondapac_app): no grant changes.
