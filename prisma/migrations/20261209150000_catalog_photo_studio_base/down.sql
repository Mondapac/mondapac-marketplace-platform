SET lock_timeout = '5s';
-- Reverses 20261209150000_catalog_photo_studio_base. The master files stay in the object store
-- until the orphan sweep takes them.

DROP TABLE "catalog"."photo_studio_jobs";
DROP TABLE "catalog"."photo_studio_settings";
DROP TABLE "catalog"."product_image_masters";
