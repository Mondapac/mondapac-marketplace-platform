-- Brands v2, phase 2 PR 1 (design admin/brands v2 section 4, owner «ساخت» 19 Dec 2026): the brand's
-- own logo and header pictures, and admin removal of an alias.
--  1. `brand_images`: one uploaded picture, `logo` or `header`. The upload goes through the shared
--     image pipeline (decoded, written again metadata-free; the raw upload is never stored). Like a
--     brand, a picture carries no Market (`@market-scope none`): the same brand page serves each one.
--  2. `brand_image_renditions`: each size and format of a picture; the object key is built from the
--     ids (CHECK), so a rendition never names another picture's file.
--  3. `brands.logo_image_id` and `header_image_id` now point at real pictures (FKs). Until today
--     they were free UUIDs typed by an admin, with no picture behind them (no upload existed and the
--     buyer site never showed them), so any value left is cleared first, with its alt text.
--  4. `brand_aliases`: the application may now delete an alias (the brand page's alias editor).
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "catalog"."brand_images" (
    "id" UUID NOT NULL,
    "slot" TEXT NOT NULL,
    "uploader_account_id" UUID NOT NULL,
    "pixel_width" INTEGER NOT NULL,
    "pixel_height" INTEGER NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "brand_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."brand_image_renditions" (
    "image_id" UUID NOT NULL,
    "size_code" TEXT NOT NULL,
    "format_code" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "sha256" BYTEA NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "pixel_width" INTEGER NOT NULL,
    "pixel_height" INTEGER NOT NULL,

    CONSTRAINT "brand_image_renditions_pkey" PRIMARY KEY ("image_id","size_code","format_code")
);

-- CreateIndex
CREATE UNIQUE INDEX "brand_image_renditions_object_key_key" ON "catalog"."brand_image_renditions"("object_key");

-- AddForeignKey
ALTER TABLE "catalog"."brand_image_renditions" ADD CONSTRAINT "brand_image_renditions_image_id_fkey" FOREIGN KEY ("image_id") REFERENCES "catalog"."brand_images"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written checks: closed lists, bounds and the key built from the ids. A logo is fitted in a
-- square box (l128, l256) and keeps transparency (PNG, WebP, AVIF); a header is cropped to 4 to 1
-- (h800, h1600) as JPEG, WebP and AVIF.
ALTER TABLE "catalog"."brand_images"
  ADD CONSTRAINT "brand_images_slot_check" CHECK ("slot" IN ('logo', 'header')),
  ADD CONSTRAINT "brand_images_pixels_check" CHECK ("pixel_width" BETWEEN 1 AND 12000 AND "pixel_height" BETWEEN 1 AND 12000),
  ADD CONSTRAINT "brand_images_byte_size_check" CHECK ("byte_size" > 0);
ALTER TABLE "catalog"."brand_image_renditions"
  ADD CONSTRAINT "brand_image_renditions_size_code_check" CHECK ("size_code" IN ('l128', 'l256', 'h800', 'h1600')),
  ADD CONSTRAINT "brand_image_renditions_format_code_check" CHECK ("format_code" IN ('png', 'jpeg', 'webp', 'avif')),
  ADD CONSTRAINT "brand_image_renditions_object_key_check" CHECK (
    "object_key" = 'brand-images/' || "image_id"::text || '/' || "size_code" || '-' || "format_code"),
  ADD CONSTRAINT "brand_image_renditions_sha256_check" CHECK (octet_length("sha256") = 32),
  ADD CONSTRAINT "brand_image_renditions_size_check" CHECK ("byte_size" > 0 AND "pixel_width" BETWEEN 1 AND 12000 AND "pixel_height" BETWEEN 1 AND 12000);

-- A picture is never changed and never deleted by the application (an unused one stays, as a site
-- logo picture does); renditions are insert-only.
CREATE FUNCTION "catalog"."brand_images_reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'catalog.%: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "brand_images_no_update" BEFORE UPDATE ON "catalog"."brand_images"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."brand_images_reject_mutation"();
CREATE TRIGGER "brand_image_renditions_no_update" BEFORE UPDATE ON "catalog"."brand_image_renditions"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."brand_images_reject_mutation"();

-- The legacy free ids name no picture: clear them (and the alt text, brands_logo_alt_check) before
-- the foreign keys. The version is not bumped: nothing a reader could see changes (the buyer site
-- never showed these ids and the admin form showed them as raw text).
UPDATE "catalog"."brands" SET "logo_image_id" = NULL, "logo_alt" = NULL WHERE "logo_image_id" IS NOT NULL;
UPDATE "catalog"."brands" SET "header_image_id" = NULL WHERE "header_image_id" IS NOT NULL;

ALTER TABLE "catalog"."brands"
  ADD CONSTRAINT "brands_logo_image_id_fkey" FOREIGN KEY ("logo_image_id")
    REFERENCES "catalog"."brand_images"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "brands_header_image_id_fkey" FOREIGN KEY ("header_image_id")
    REFERENCES "catalog"."brand_images"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- The foreign keys need an index on the referencing side only for a delete of a picture, which the
-- application never makes; none is added.

-- A brand's logo is a picture uploaded as a logo, its header one uploaded as a header (the use
-- case checks it first; this is the database's own guard). Error 23514 names the column.
CREATE FUNCTION "catalog"."brands_check_picture_slots"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."logo_image_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "catalog"."brand_images"
    WHERE "id" = NEW."logo_image_id" AND "slot" = 'logo'
  ) THEN
    RAISE EXCEPTION 'brands.logo_image_id must name a logo picture'
      USING ERRCODE = '23514', COLUMN = 'logo_image_id';
  END IF;
  IF NEW."header_image_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "catalog"."brand_images"
    WHERE "id" = NEW."header_image_id" AND "slot" = 'header'
  ) THEN
    RAISE EXCEPTION 'brands.header_image_id must name a header picture'
      USING ERRCODE = '23514', COLUMN = 'header_image_id';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "brands_check_picture_slots"
  BEFORE INSERT OR UPDATE OF "logo_image_id", "header_image_id" ON "catalog"."brands"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."brands_check_picture_slots"();

-- Grants: a picture and its renditions are inserted and read. An alias may now be removed by an
-- admin (it was insert-only, moving only with a merge).
GRANT SELECT, INSERT ON TABLE "catalog"."brand_images" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "catalog"."brand_image_renditions" TO "mondapac_app";
GRANT DELETE ON TABLE "catalog"."brand_aliases" TO "mondapac_app";
