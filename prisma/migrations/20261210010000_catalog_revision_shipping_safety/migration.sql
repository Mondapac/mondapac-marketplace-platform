SET lock_timeout = '5s';
-- Catalog: core group plan phase 1, "Shipping and safety". A product revision carries the storage
-- temperature and the dangerous-goods class of the product as structured fields (not attribute
-- values), from the kernel's lists that shipping matches fleets by. Both are NULL on every revision
-- stored before this migration: stored revisions are content-hashed and never rewritten; the next
-- submit sets the temperature (required) and, when the author fills it, the class.

-- AlterTable
ALTER TABLE "catalog"."product_revisions" ADD COLUMN     "dangerous_goods" TEXT,
ADD COLUMN     "storage_temperature" TEXT;

-- Hand-written checks, added NOT VALID: this migration runs as one transaction and holds the
-- ACCESS EXCLUSIVE lock of ADD COLUMN to its end, so it does not scan the existing rows here. The
-- next migration (20261210010100) validates them in a transaction of its own, under a SHARE UPDATE
-- EXCLUSIVE lock that lets submits keep inserting (docs/design/data/platform.md, lock impact).
-- New rows are checked from now on either way.
ALTER TABLE "catalog"."product_revisions"
  ADD CONSTRAINT "product_revisions_storage_temperature_check"
    CHECK ("storage_temperature" IN ('ambient', 'chilled', 'frozen')) NOT VALID,
  ADD CONSTRAINT "product_revisions_dangerous_goods_check"
    CHECK ("dangerous_goods" IN ('none', 'lithium-batteries', 'aerosol', 'flammable', 'corrosive', 'other')) NOT VALID;

-- The table stays insert-only (INSERT, SELECT for mondapac_app): no grant changes.
