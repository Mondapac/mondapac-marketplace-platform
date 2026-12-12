SET lock_timeout = '5s';
-- Slide, popup and store logo/banner pictures in WebP and AVIF besides JPEG (storefront speed PR).
--
-- A rendition row now has a format: `format_code` is 'jpeg' (every existing row, by the default),
-- 'webp' or 'avif', and the key of a row is (market, image, size, format). The size CHECKs stay.
-- A slide object key of a JPEG does not change; a WebP or AVIF file is `<size>-webp` or `-avif`.
-- A store image key keeps its seller prefix CHECK and ends in `/<size>-webp` or `-avif`.
-- No new table, no new grant: the application role keeps SELECT and INSERT, so a rendition row is
-- still insert-only.

ALTER TABLE "storefront"."slide_image_renditions"
  ADD COLUMN "format_code" TEXT NOT NULL DEFAULT 'jpeg';

ALTER TABLE "storefront"."slide_image_renditions"
  DROP CONSTRAINT "slide_image_renditions_pkey",
  DROP CONSTRAINT "slide_image_renditions_object_key_check",
  ADD CONSTRAINT "slide_image_renditions_pkey" PRIMARY KEY ("market_id","image_id","size_code","format_code"),
  ADD CONSTRAINT "slide_image_renditions_format_code_check" CHECK ("format_code" IN ('jpeg', 'webp', 'avif')),
  ADD CONSTRAINT "slide_image_renditions_object_key_check" CHECK (
    "object_key" = 'slide-images/' || "image_id"::text || '/' || "size_code"
      || CASE WHEN "format_code" = 'jpeg' THEN '' ELSE '-' || "format_code" END);

ALTER TABLE "sellers"."store_image_renditions"
  ADD COLUMN "format_code" TEXT NOT NULL DEFAULT 'jpeg';

ALTER TABLE "sellers"."store_image_renditions"
  DROP CONSTRAINT "store_image_renditions_pkey",
  ADD CONSTRAINT "store_image_renditions_pkey" PRIMARY KEY ("market_id","image_id","size_code","format_code"),
  ADD CONSTRAINT "store_image_renditions_format_code_check" CHECK ("format_code" IN ('jpeg', 'webp', 'avif'));
