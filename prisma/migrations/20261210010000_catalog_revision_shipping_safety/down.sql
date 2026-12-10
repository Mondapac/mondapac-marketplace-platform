SET lock_timeout = '5s';
-- Reverses 20261210010000_catalog_revision_shipping_safety.

ALTER TABLE "catalog"."product_revisions"
  DROP CONSTRAINT "product_revisions_dangerous_goods_check",
  DROP CONSTRAINT "product_revisions_storage_temperature_check",
  DROP COLUMN "dangerous_goods",
  DROP COLUMN "storage_temperature";
