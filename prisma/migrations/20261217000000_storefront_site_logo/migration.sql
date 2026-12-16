-- Storefront settings, Logo tab: the site logo of the buyer site header and footer.
--  1. `site_logo_images`: one row per upload for one slot (main, mark, footer), insert-only.
--  2. `site_logo_renditions`: the sizes (h40, h80; m32, m64 for the mark) in PNG, WebP and AVIF;
--     the object key is built from the ids (CHECK).
--  3. `site_logo_settings`: insert-only versions of which picture each slot shows.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "storefront"."site_logo_images" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "slot" TEXT NOT NULL,
    "uploader_account_id" UUID NOT NULL,
    "pixel_width" INTEGER NOT NULL,
    "pixel_height" INTEGER NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "site_logo_images_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "storefront"."site_logo_renditions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "image_id" UUID NOT NULL,
    "size_code" TEXT NOT NULL,
    "format_code" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "sha256" BYTEA NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "pixel_width" INTEGER NOT NULL,
    "pixel_height" INTEGER NOT NULL,

    CONSTRAINT "site_logo_renditions_pkey" PRIMARY KEY ("market_id","image_id","size_code","format_code")
);

-- CreateTable
CREATE TABLE "storefront"."site_logo_settings" (
    "market_id" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "main_image_id" UUID,
    "mark_image_id" UUID,
    "footer_image_id" UUID,
    "footer_enabled" BOOLEAN NOT NULL,
    "alt_text" VARCHAR(125),
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "site_logo_settings_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateIndex
CREATE UNIQUE INDEX "site_logo_renditions_market_id_object_key_key" ON "storefront"."site_logo_renditions"("market_id", "object_key");

-- AddForeignKey
ALTER TABLE "storefront"."site_logo_renditions" ADD CONSTRAINT "site_logo_renditions_market_id_image_id_fkey" FOREIGN KEY ("market_id", "image_id") REFERENCES "storefront"."site_logo_images"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
-- The settings name pictures by id with no foreign key (Prisma cannot describe a composite key that
-- is part null); the use case checks that each id is a picture of this Market made for that slot,
-- and pictures are never deleted.

-- Hand-written checks: closed lists, bounds and the key built from the ids.
ALTER TABLE "storefront"."site_logo_images"
  ADD CONSTRAINT "site_logo_images_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "site_logo_images_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "site_logo_images_slot_check" CHECK ("slot" IN ('main', 'mark', 'footer')),
  ADD CONSTRAINT "site_logo_images_pixels_check" CHECK ("pixel_width" BETWEEN 1 AND 12000 AND "pixel_height" BETWEEN 1 AND 12000),
  ADD CONSTRAINT "site_logo_images_byte_size_check" CHECK ("byte_size" > 0);
ALTER TABLE "storefront"."site_logo_renditions"
  ADD CONSTRAINT "site_logo_renditions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "site_logo_renditions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "site_logo_renditions_size_code_check" CHECK ("size_code" IN ('h40', 'h80', 'm32', 'm64')),
  ADD CONSTRAINT "site_logo_renditions_format_code_check" CHECK ("format_code" IN ('png', 'webp', 'avif')),
  ADD CONSTRAINT "site_logo_renditions_object_key_check" CHECK (
    "object_key" = 'site-logos/' || "image_id"::text || '/' || "size_code"
      || CASE WHEN "format_code" = 'png' THEN '' ELSE '-' || "format_code" END),
  ADD CONSTRAINT "site_logo_renditions_sha256_check" CHECK (octet_length("sha256") = 32),
  ADD CONSTRAINT "site_logo_renditions_size_check" CHECK ("byte_size" > 0 AND "pixel_width" BETWEEN 1 AND 12000 AND "pixel_height" BETWEEN 1 AND 12000);
ALTER TABLE "storefront"."site_logo_settings"
  ADD CONSTRAINT "site_logo_settings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "site_logo_settings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "site_logo_settings_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "site_logo_settings_alt_text_check" CHECK ("alt_text" IS NULL OR char_length("alt_text") BETWEEN 1 AND 125),
  ADD CONSTRAINT "site_logo_settings_footer_check" CHECK (NOT "footer_enabled" OR "footer_image_id" IS NOT NULL);

-- Grants: inserted and read, never updated or deleted by the application.
GRANT SELECT, INSERT ON TABLE "storefront"."site_logo_images" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "storefront"."site_logo_renditions" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "storefront"."site_logo_settings" TO "mondapac_app";
