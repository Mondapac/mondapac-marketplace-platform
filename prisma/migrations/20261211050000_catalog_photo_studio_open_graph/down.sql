SET lock_timeout = '5s';
-- Reverses 20261211050000_catalog_photo_studio_open_graph. The og rows go first (the old check
-- refuses them); their files stay under the job's key and go with the photo's other studio files.

DELETE FROM "catalog"."product_image_studio_renditions" WHERE "size_code" = 'og';

ALTER TABLE "catalog"."product_image_studio_renditions"
  DROP CONSTRAINT "product_image_studio_renditions_og_jpeg_check",
  DROP CONSTRAINT "product_image_studio_renditions_size_code_check",
  ADD CONSTRAINT "product_image_studio_renditions_size_code_check" CHECK ("size_code" IN ('thumb', 'card', 'medium', 'large', 'zoom'));
