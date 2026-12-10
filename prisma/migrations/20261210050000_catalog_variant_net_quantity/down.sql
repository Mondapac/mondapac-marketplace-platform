SET lock_timeout = '5s';
-- Reverses 20261210050000_catalog_variant_net_quantity.

ALTER TABLE "catalog"."product_revision_variants"
  DROP CONSTRAINT "product_revision_variants_net_quantity_check",
  DROP COLUMN "net_quantity_unit",
  DROP COLUMN "net_quantity_amount";
