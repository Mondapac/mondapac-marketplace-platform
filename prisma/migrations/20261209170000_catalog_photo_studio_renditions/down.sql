SET lock_timeout = '5s';
-- Reverses 20261209170000_catalog_photo_studio_renditions. The studio files stay in the object
-- store until the orphan sweep takes them.

DROP TABLE "catalog"."product_image_studio_renditions";
