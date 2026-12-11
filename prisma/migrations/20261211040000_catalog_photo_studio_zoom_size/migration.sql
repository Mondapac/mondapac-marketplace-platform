SET lock_timeout = '5s';
-- Catalog: photo studio phase 3f. The studio version gains the `zoom` size (up to 2048 px on a
-- side) for the product page's enlarged view. Only the size check widens; no column changes.
-- Added NOT VALID, then validated. Within the migration's one transaction the DROP/ADD keeps an
-- ACCESS EXCLUSIVE lock to the end, so the split does not avoid blocking writes; the table holds
-- only studio files (none while the studio is off), so the lock is brief.

ALTER TABLE "catalog"."product_image_studio_renditions"
  DROP CONSTRAINT "product_image_studio_renditions_size_code_check",
  ADD CONSTRAINT "product_image_studio_renditions_size_code_check" CHECK ("size_code" IN ('thumb', 'card', 'medium', 'large', 'zoom')) NOT VALID;

ALTER TABLE "catalog"."product_image_studio_renditions"
  VALIDATE CONSTRAINT "product_image_studio_renditions_size_code_check";
