SET lock_timeout = '5s';
-- Reverses 20261211100000_catalog_photo_studio_invisible_mark.

DROP TABLE "catalog"."product_image_marks";
ALTER TABLE "catalog"."photo_studio_settings" DROP COLUMN "invisible_mark";
