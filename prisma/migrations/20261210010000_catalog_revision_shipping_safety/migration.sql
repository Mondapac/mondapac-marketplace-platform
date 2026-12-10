SET lock_timeout = '5s';
-- Catalog: core group plan phase 1, "Shipping and safety". A product revision carries the storage
-- temperature and the dangerous-goods class of the product as structured fields (not attribute
-- values), from the kernel's lists that shipping matches fleets by. Both are NULL on every revision
-- stored before this migration: stored revisions are content-hashed and never rewritten; the next
-- submit sets the temperature (required) and, when the author fills it, the class.

-- AlterTable
ALTER TABLE "catalog"."product_revisions" ADD COLUMN     "dangerous_goods" TEXT,
ADD COLUMN     "storage_temperature" TEXT;

-- Hand-written checks. Added NOT VALID and validated after, so the scan of the existing rows (all
-- NULL) holds only a SHARE UPDATE EXCLUSIVE lock and submits keep inserting meanwhile.
ALTER TABLE "catalog"."product_revisions"
  ADD CONSTRAINT "product_revisions_storage_temperature_check"
    CHECK ("storage_temperature" IN ('ambient', 'chilled', 'frozen')) NOT VALID,
  ADD CONSTRAINT "product_revisions_dangerous_goods_check"
    CHECK ("dangerous_goods" IN ('none', 'lithium-batteries', 'aerosol', 'flammable', 'corrosive', 'other')) NOT VALID;
ALTER TABLE "catalog"."product_revisions" VALIDATE CONSTRAINT "product_revisions_storage_temperature_check";
ALTER TABLE "catalog"."product_revisions" VALIDATE CONSTRAINT "product_revisions_dangerous_goods_check";

-- The table stays insert-only (INSERT, SELECT for mondapac_app): no grant changes.
