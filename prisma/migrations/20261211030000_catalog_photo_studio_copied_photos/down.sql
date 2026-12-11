SET lock_timeout = '5s';
-- Reverses 20261211030000_catalog_photo_studio_copied_photos.

DROP INDEX "catalog"."product_image_quality_dhash_bands_idx";
ALTER TABLE "catalog"."product_image_quality"
  DROP COLUMN "copied_from_image_id",
  DROP COLUMN "copied_from_product_id",
  DROP COLUMN "dhash_bands";
