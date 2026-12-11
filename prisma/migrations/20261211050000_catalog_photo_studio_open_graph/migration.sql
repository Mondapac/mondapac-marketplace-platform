SET lock_timeout = '5s';
-- Catalog: photo studio phase 3f, part 2. The studio version gains the `og` size (1200 x 630, the
-- link preview), JPEG only. Only checks change; added NOT VALID, then validated. Within the one
-- transaction the DROP/ADD keeps an ACCESS EXCLUSIVE lock to the end; the table holds only studio
-- files (none while the studio is off), so the lock is brief.

ALTER TABLE "catalog"."product_image_studio_renditions"
  DROP CONSTRAINT "product_image_studio_renditions_size_code_check",
  ADD CONSTRAINT "product_image_studio_renditions_size_code_check" CHECK ("size_code" IN ('thumb', 'card', 'medium', 'large', 'zoom', 'og')) NOT VALID,
  ADD CONSTRAINT "product_image_studio_renditions_og_jpeg_check" CHECK ("size_code" <> 'og' OR ("format_code" = 'jpeg' AND "pixel_width" = 1200 AND "pixel_height" = 630)) NOT VALID;

ALTER TABLE "catalog"."product_image_studio_renditions"
  VALIDATE CONSTRAINT "product_image_studio_renditions_size_code_check";
ALTER TABLE "catalog"."product_image_studio_renditions"
  VALIDATE CONSTRAINT "product_image_studio_renditions_og_jpeg_check";
