-- Reverses 20261219040000_catalog_brand_images (docs/design/data/catalog.md 8.3).
-- Development and CI only: the brand pictures are lost (their files stay in the object store) and
-- every brand loses its logo, alt text and header. The legacy free ids cleared by the up step are
-- not restored (they named no picture).
REVOKE DELETE ON TABLE "catalog"."brand_aliases" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "catalog"."brand_image_renditions" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "catalog"."brand_images" FROM "mondapac_app";
DROP TRIGGER "brands_check_picture_slots" ON "catalog"."brands";
DROP FUNCTION "catalog"."brands_check_picture_slots"();
ALTER TABLE "catalog"."brands"
  DROP CONSTRAINT "brands_logo_image_id_fkey",
  DROP CONSTRAINT "brands_header_image_id_fkey";
UPDATE "catalog"."brands" SET "logo_image_id" = NULL, "logo_alt" = NULL WHERE "logo_image_id" IS NOT NULL;
UPDATE "catalog"."brands" SET "header_image_id" = NULL WHERE "header_image_id" IS NOT NULL;
DROP TABLE "catalog"."brand_image_renditions";
DROP TABLE "catalog"."brand_images";
DROP FUNCTION "catalog"."brand_images_reject_mutation"();
