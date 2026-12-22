-- Category allergen presets (diet and allergen DA3 part 5b): a category carries a starting mark
-- ("dairy: milk Contains") that the seller of a product in it may apply to the Food facts card.
-- Nothing is backfilled: an admin sets the presets. Safety: a blocked statement fails, not queues.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."category_allergen_presets" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "allergen_code" TEXT NOT NULL,
    "mark" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_allergen_presets_pkey" PRIMARY KEY ("market_id","category_id","allergen_code")
);

-- AddForeignKey
ALTER TABLE "catalog"."category_allergen_presets" ADD CONSTRAINT "category_allergen_presets_market_id_category_id_fkey" FOREIGN KEY ("market_id", "category_id") REFERENCES "catalog"."platform_categories"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: CHECKs. A preset never says "none" (no data never means none, plan section 5); the
-- application checks the allergen code against the Market's active list.
ALTER TABLE "catalog"."category_allergen_presets"
  ADD CONSTRAINT "category_allergen_presets_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "category_allergen_presets_allergen_code_check" CHECK ("allergen_code" ~ '^[a-z][a-z0-9-]{0,62}$'),
  ADD CONSTRAINT "category_allergen_presets_mark_check" CHECK ("mark" IN ('contains', 'may-contain'));

-- Grants (database-designer). A row changes only in its mark and who and when; the key, creator and
-- creation time never change. A row is removed by deleting it.
GRANT SELECT, INSERT, DELETE, UPDATE ("mark", "updated_by", "updated_at")
  ON TABLE "catalog"."category_allergen_presets" TO "mondapac_app";
