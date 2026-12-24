SET lock_timeout = '5s';
-- Reverses 20261224140000_storefront_slide_images_popup_size. The rows of the popup sizes are removed
-- (their files stay in the object store until the orphan sweep takes them); each image keeps its
-- wide sizes.

DELETE FROM "storefront"."slide_image_renditions" WHERE "size_code" IN ('popup', 'popup-small');
ALTER TABLE "storefront"."slide_image_renditions"
  DROP CONSTRAINT "slide_image_renditions_size_code_check",
  ADD CONSTRAINT "slide_image_renditions_size_code_check" CHECK (
    "size_code" IN ('desktop', 'desktop-small', 'mobile', 'mobile-small'));
ALTER TABLE "storefront"."slide_images"
  DROP CONSTRAINT "slide_images_popup_size_check",
  DROP COLUMN "popup_width",
  DROP COLUMN "popup_height";
