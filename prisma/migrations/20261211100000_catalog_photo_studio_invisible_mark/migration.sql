SET lock_timeout = '5s';
-- Catalog: photo studio phase 3g. The invisible mark (design section 13): every studio size of a
-- photo carries a 32-bit mark number in its brightness, and this table says which photo a number
-- belongs to, so the admin «Check a photo» can trace a copy found elsewhere. One number per photo,
-- drawn at random by the photo worker the first time it marks the photo (a clash is drawn again),
-- and kept for every later studio set of the photo.

-- The settings switch: a new settings column, on by default (the design: only the invisible mark
-- is switched on until the seller-terms clause allows a visible one). A constant default is
-- metadata only: the existing versions read true, no row is rewritten.
ALTER TABLE "catalog"."photo_studio_settings" ADD COLUMN "invisible_mark" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "catalog"."product_image_marks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "mark" BIGINT NOT NULL,
    "image_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_image_marks_pkey" PRIMARY KEY ("market_id","mark")
);

-- One number per photo.
CREATE UNIQUE INDEX "product_image_marks_market_id_image_id_key" ON "catalog"."product_image_marks"("market_id", "image_id");

-- No foreign key to the photo on purpose: the number must still answer after the seller deleted
-- the photo (a copy found later is still ours), as photo_studio_seller_cutouts.

-- Hand-written checks.
ALTER TABLE "catalog"."product_image_marks"
  ADD CONSTRAINT "product_image_marks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_image_marks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_image_marks_mark_check" CHECK ("mark" BETWEEN 0 AND 4294967295);

-- A number is written once: the triggers refuse UPDATE and TRUNCATE, and the application has no
-- DELETE grant.
CREATE TRIGGER "product_image_marks_no_update" BEFORE UPDATE
  ON "catalog"."product_image_marks"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_image_marks_no_truncate" BEFORE TRUNCATE
  ON "catalog"."product_image_marks"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();

GRANT SELECT, INSERT ON TABLE "catalog"."product_image_marks" TO "mondapac_app";
