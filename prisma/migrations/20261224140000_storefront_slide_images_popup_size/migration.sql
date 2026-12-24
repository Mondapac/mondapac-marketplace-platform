SET lock_timeout = '5s';
-- Picture-only popup (popup upgrade PR 3.7): an image of the slide library may also hold the whole,
-- uncropped picture of a popup, in two sizes: `popup` (at most 1200 pixels a side) and `popup-small`
-- (at most 600).
--  1. `slide_images.popup_width` and `popup_height`: the size of the `popup` rendition, both null
--     for an image without one (every existing row). The buyer site keeps the picture's room with it.
--  2. `slide_image_renditions.size_code` takes the two new sizes. The key CHECK is built from
--     `size_code` and needs no change.
-- No new table, no new grant: both tables stay insert-only for the application role.

ALTER TABLE "storefront"."slide_images"
  ADD COLUMN "popup_width" INTEGER,
  ADD COLUMN "popup_height" INTEGER,
  ADD CONSTRAINT "slide_images_popup_size_check" CHECK (
    ("popup_width" IS NULL AND "popup_height" IS NULL)
    OR ("popup_width" IS NOT NULL AND "popup_height" IS NOT NULL
      AND "popup_width" BETWEEN 1 AND 12000 AND "popup_height" BETWEEN 1 AND 12000));

ALTER TABLE "storefront"."slide_image_renditions"
  DROP CONSTRAINT "slide_image_renditions_size_code_check",
  ADD CONSTRAINT "slide_image_renditions_size_code_check" CHECK (
    "size_code" IN ('desktop', 'desktop-small', 'mobile', 'mobile-small', 'popup', 'popup-small'));
