SET lock_timeout = '5s';
-- Reverses 20261211040000_catalog_photo_studio_zoom_size. The zoom rows go first (the old check
-- refuses them); their files stay under the job's key and go with the photo's other studio files.

DELETE FROM "catalog"."product_image_studio_renditions" WHERE "size_code" = 'zoom';

ALTER TABLE "catalog"."product_image_studio_renditions"
  DROP CONSTRAINT "product_image_studio_renditions_size_code_check",
  ADD CONSTRAINT "product_image_studio_renditions_size_code_check" CHECK ("size_code" IN ('thumb', 'card', 'medium', 'large'));
