SET lock_timeout = '5s';
-- Catalog: photo studio phase 1b. The studio version of a photo: one row per size and format for
-- each job that produced one. Nothing reads these yet (phase 1d); the public photo files are unchanged.

-- CreateTable
CREATE TABLE "catalog"."product_image_studio_renditions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "image_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "size_code" TEXT NOT NULL,
    "format_code" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "sha256" BYTEA NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "pixel_width" INTEGER NOT NULL,
    "pixel_height" INTEGER NOT NULL,

    CONSTRAINT "product_image_studio_renditions_pkey" PRIMARY KEY ("market_id","job_id","size_code","format_code")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_image_studio_renditions_market_id_object_key_key" ON "catalog"."product_image_studio_renditions"("market_id", "object_key");
CREATE INDEX "product_image_studio_renditions_market_id_image_id_idx" ON "catalog"."product_image_studio_renditions"("market_id", "image_id");

-- AddForeignKey
ALTER TABLE "catalog"."product_image_studio_renditions" ADD CONSTRAINT "product_image_studio_renditions_market_id_image_id_product_fkey" FOREIGN KEY ("market_id", "image_id", "product_id") REFERENCES "catalog"."product_images"("market_id", "id", "product_id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "catalog"."product_image_studio_renditions" ADD CONSTRAINT "product_image_studio_renditions_market_id_job_id_fkey" FOREIGN KEY ("market_id", "job_id") REFERENCES "catalog"."photo_studio_jobs"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written checks.
ALTER TABLE "catalog"."product_image_studio_renditions"
  ADD CONSTRAINT "product_image_studio_renditions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_image_studio_renditions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_image_studio_renditions_size_code_check" CHECK ("size_code" IN ('thumb', 'card', 'medium', 'large')),
  ADD CONSTRAINT "product_image_studio_renditions_format_code_check" CHECK ("format_code" IN ('jpeg', 'webp', 'avif')),
  ADD CONSTRAINT "product_image_studio_renditions_object_key_check" CHECK ("object_key" LIKE "product_id"::text || '/' || "image_id"::text || '/studio-' || "job_id"::text || '/%'),
  ADD CONSTRAINT "product_image_studio_renditions_sha256_check" CHECK (octet_length("sha256") = 32),
  ADD CONSTRAINT "product_image_studio_renditions_size_check" CHECK ("byte_size" > 0 AND "pixel_width" BETWEEN 1 AND 12000 AND "pixel_height" BETWEEN 1 AND 12000);

-- Rows are inserted once (a trigger refuses UPDATE) and read; a superseded set is deleted by the
-- use case that replaces it. A photo's rows go with it by the cascade (no grant needed).
CREATE TRIGGER "product_image_studio_renditions_no_update" BEFORE UPDATE
  ON "catalog"."product_image_studio_renditions"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."product_image_studio_renditions" TO "mondapac_app";
