SET lock_timeout = '5s';
-- Catalog: photo studio phase 1d. Which version of a photo the shop shows: the studio version
-- (the default; a photo with no row) or the seller's Original. One row per photo, upserted.

-- CreateTable
CREATE TABLE "catalog"."product_image_studio_choices" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "image_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "choice" TEXT NOT NULL,
    "chosen_at" TIMESTAMPTZ(6) NOT NULL,
    "chosen_by_account_id" UUID NOT NULL,

    CONSTRAINT "product_image_studio_choices_pkey" PRIMARY KEY ("market_id","image_id")
);

-- AddForeignKey
ALTER TABLE "catalog"."product_image_studio_choices" ADD CONSTRAINT "product_image_studio_choices_market_id_image_id_product_id_fkey" FOREIGN KEY ("market_id", "image_id", "product_id") REFERENCES "catalog"."product_images"("market_id", "id", "product_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written checks.
ALTER TABLE "catalog"."product_image_studio_choices"
  ADD CONSTRAINT "product_image_studio_choices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_image_studio_choices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_image_studio_choices_choice_check" CHECK ("choice" IN ('studio', 'original'));

-- A row is inserted once and then only its choice moves (who and when are rewritten with it); the
-- row goes with the photo by the cascade.
GRANT SELECT, INSERT ON TABLE "catalog"."product_image_studio_choices" TO "mondapac_app";
GRANT UPDATE ("choice", "chosen_at", "chosen_by_account_id") ON TABLE "catalog"."product_image_studio_choices" TO "mondapac_app";
