-- SEO tab, phase 1: the default share image and the site icon (favicon) an admin uploads.
-- The upload goes through the shared image pipeline (decoded and written again, metadata-free; the
-- raw upload is never stored). The Market is stored on every row.
--  1. `seo_images`: one row per upload (kind share or icon), insert-only.
--  2. `seo_image_renditions`: the files made from it; the object key is built from the ids (CHECK).
--  3. `site_icon_choices`: insert-only history of which icon is the Market's site icon; the newest
--     row wins and a row without an image means "no icon" (the leaf icon is shown).
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "storefront"."seo_images" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "uploader_account_id" UUID NOT NULL,
    "pixel_width" INTEGER NOT NULL,
    "pixel_height" INTEGER NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "seo_images_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "storefront"."seo_image_renditions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "image_id" UUID NOT NULL,
    "size_code" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "sha256" BYTEA NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "pixel_width" INTEGER NOT NULL,
    "pixel_height" INTEGER NOT NULL,

    CONSTRAINT "seo_image_renditions_pkey" PRIMARY KEY ("market_id","image_id","size_code")
);

-- CreateTable
CREATE TABLE "storefront"."site_icon_choices" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "image_id" UUID,
    "chosen_by_account_id" UUID NOT NULL,
    "chosen_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "site_icon_choices_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seo_image_renditions_market_id_object_key_key" ON "storefront"."seo_image_renditions"("market_id", "object_key");

-- CreateIndex
CREATE INDEX "site_icon_choices_market_id_chosen_at_idx" ON "storefront"."site_icon_choices"("market_id", "chosen_at" DESC);

-- AddForeignKey
ALTER TABLE "storefront"."seo_image_renditions" ADD CONSTRAINT "seo_image_renditions_market_id_image_id_fkey" FOREIGN KEY ("market_id", "image_id") REFERENCES "storefront"."seo_images"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written checks: closed lists, bounds and the key built from the ids.
ALTER TABLE "storefront"."seo_images"
  ADD CONSTRAINT "seo_images_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seo_images_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seo_images_kind_check" CHECK ("kind" IN ('share', 'icon')),
  ADD CONSTRAINT "seo_images_pixels_check" CHECK ("pixel_width" BETWEEN 1 AND 12000 AND "pixel_height" BETWEEN 1 AND 12000),
  ADD CONSTRAINT "seo_images_byte_size_check" CHECK ("byte_size" > 0);
ALTER TABLE "storefront"."seo_image_renditions"
  ADD CONSTRAINT "seo_image_renditions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seo_image_renditions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seo_image_renditions_size_code_check" CHECK ("size_code" IN
    ('share', 'favicon-ico', 'icon-48', 'icon-96', 'apple-180', 'icon-192', 'icon-512', 'maskable-512')),
  ADD CONSTRAINT "seo_image_renditions_object_key_check" CHECK (
    "object_key" = 'seo-images/' || "image_id"::text || '/' || "size_code"),
  ADD CONSTRAINT "seo_image_renditions_sha256_check" CHECK (octet_length("sha256") = 32),
  ADD CONSTRAINT "seo_image_renditions_size_check" CHECK ("byte_size" > 0 AND "pixel_width" BETWEEN 1 AND 12000 AND "pixel_height" BETWEEN 1 AND 12000);
ALTER TABLE "storefront"."site_icon_choices"
  ADD CONSTRAINT "site_icon_choices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "site_icon_choices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Grants: inserted and read, never updated or deleted by the application.
GRANT SELECT, INSERT ON TABLE "storefront"."seo_images" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "storefront"."seo_image_renditions" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "storefront"."site_icon_choices" TO "mondapac_app";
