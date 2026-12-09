SET lock_timeout = '5s';
-- Catalog: photo studio phase 1c. Quality control of a photo: warning flags, the numbers behind
-- them and the difference hash used to find the same picture twice. Nothing shows it yet (phase 1d).

-- CreateTable
CREATE TABLE "catalog"."product_image_quality" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "image_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "flags" TEXT[] NOT NULL,
    "metrics" JSONB NOT NULL,
    "dhash" BYTEA NOT NULL,
    "duplicate_of_image_id" UUID,
    "engine_version" TEXT NOT NULL,
    "checked_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_image_quality_pkey" PRIMARY KEY ("market_id","image_id")
);

-- CreateIndex
CREATE INDEX "product_image_quality_market_id_product_id_idx" ON "catalog"."product_image_quality"("market_id", "product_id");

-- AddForeignKey
ALTER TABLE "catalog"."product_image_quality" ADD CONSTRAINT "product_image_quality_market_id_image_id_product_id_fkey" FOREIGN KEY ("market_id", "image_id", "product_id") REFERENCES "catalog"."product_images"("market_id", "id", "product_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written checks.
ALTER TABLE "catalog"."product_image_quality"
  ADD CONSTRAINT "product_image_quality_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_image_quality_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_image_quality_flags_check" CHECK ("flags" <@ ARRAY['small', 'blurry', 'dark', 'bright', 'cut-off', 'duplicate']::text[] AND cardinality("flags") <= 6),
  ADD CONSTRAINT "product_image_quality_dhash_check" CHECK (octet_length("dhash") = 8),
  ADD CONSTRAINT "product_image_quality_metrics_check" CHECK (jsonb_typeof("metrics") = 'object'),
  ADD CONSTRAINT "product_image_quality_duplicate_check" CHECK (("duplicate_of_image_id" IS NOT NULL) = ("flags" @> ARRAY['duplicate']::text[]) AND "duplicate_of_image_id" IS DISTINCT FROM "image_id");

-- Written once with the studio job's result (a trigger refuses UPDATE); a photo's row goes with it
-- by the cascade. `duplicate_of_image_id` is a hint, not a foreign key: the earlier photo may be deleted.
CREATE TRIGGER "product_image_quality_no_update" BEFORE UPDATE
  ON "catalog"."product_image_quality"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
GRANT SELECT, INSERT ON TABLE "catalog"."product_image_quality" TO "mondapac_app";
