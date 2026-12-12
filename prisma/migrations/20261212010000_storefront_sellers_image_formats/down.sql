SET lock_timeout = '5s';
-- Reverses 20261212010000_storefront_sellers_image_formats. The WebP and AVIF rows are removed
-- (their files stay in the object store until the orphan sweep takes them), then the key is the
-- old one.

DELETE FROM "storefront"."slide_image_renditions" WHERE "format_code" <> 'jpeg';
ALTER TABLE "storefront"."slide_image_renditions"
  DROP CONSTRAINT "slide_image_renditions_object_key_check",
  DROP CONSTRAINT "slide_image_renditions_format_code_check",
  DROP CONSTRAINT "slide_image_renditions_pkey",
  ADD CONSTRAINT "slide_image_renditions_pkey" PRIMARY KEY ("market_id","image_id","size_code"),
  ADD CONSTRAINT "slide_image_renditions_object_key_check" CHECK (
    "object_key" = 'slide-images/' || "image_id"::text || '/' || "size_code");
ALTER TABLE "storefront"."slide_image_renditions" DROP COLUMN "format_code";

DELETE FROM "sellers"."store_image_renditions" WHERE "format_code" <> 'jpeg';
ALTER TABLE "sellers"."store_image_renditions"
  DROP CONSTRAINT "store_image_renditions_format_code_check",
  DROP CONSTRAINT "store_image_renditions_pkey",
  ADD CONSTRAINT "store_image_renditions_pkey" PRIMARY KEY ("market_id","image_id","size_code");
ALTER TABLE "sellers"."store_image_renditions" DROP COLUMN "format_code";
