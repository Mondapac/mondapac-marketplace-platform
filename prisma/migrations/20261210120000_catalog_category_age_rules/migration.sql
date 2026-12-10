-- Category age rules (core group phase 4): a category carries a minimum buyer age for a whole
-- Market or for one region (state) of it. Products inherit from their category and its ancestors.
-- Nothing is backfilled: an admin sets the rules. Safety: a blocked statement fails, not queues.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."category_age_rules" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "region_code" TEXT NOT NULL,
    "minimum_age" SMALLINT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_age_rules_pkey" PRIMARY KEY ("market_id","category_id","region_code")
);

-- CreateIndex
CREATE INDEX "category_age_rules_market_id_region_code_idx" ON "catalog"."category_age_rules"("market_id", "region_code");

-- AddForeignKey
ALTER TABLE "catalog"."category_age_rules" ADD CONSTRAINT "category_age_rules_market_id_category_id_fkey" FOREIGN KEY ("market_id", "category_id") REFERENCES "catalog"."platform_categories"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: CHECKs. An empty region code means the whole Market; a region code is the form of
-- an ISO 3166-2 suffix (AU QLD); the application checks it against the Market's region list.
ALTER TABLE "catalog"."category_age_rules"
  ADD CONSTRAINT "category_age_rules_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "category_age_rules_region_code_check" CHECK ("region_code" = '' OR "region_code" ~ '^[A-Z0-9]{1,3}$'),
  ADD CONSTRAINT "category_age_rules_minimum_age_check" CHECK ("minimum_age" IN (16, 18, 21));

-- Grants (database-designer). A rule changes only in its age and who and when; the key, creator
-- and creation time never change. A rule is removed by deleting its row.
GRANT SELECT, INSERT, DELETE, UPDATE ("minimum_age", "updated_by", "updated_at")
  ON TABLE "catalog"."category_age_rules" TO "mondapac_app";
