-- Diet and allergen plan, DA2 part 4: buyer reports of a mistake in a product's diet and allergen
-- facts (catalog.product_diet_reports). New table, empty; no backfill. Insert-only: a report is
-- never changed or deleted. Lock order of a report's unit: product_diet_reviews (the open row,
-- locked by its conditional update or the partial unique), then this table.
SET lock_timeout = '5s';
SET statement_timeout = '60s';
-- The target of the reports' composite key (the Market leads every key, PM6). Built on an empty
-- or small table: product_diet_reviews only fills as products are published since 19 Dec.
CREATE UNIQUE INDEX "product_diet_reviews_market_id_id_key" ON "catalog"."product_diet_reviews"("market_id", "id");

-- CreateTable
CREATE TABLE "catalog"."product_diet_reports" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "facts_hash" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "review_id" UUID NOT NULL,
    "reported_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_diet_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_diet_reports_market_id_product_id_facts_hash_accoun_key" ON "catalog"."product_diet_reports"("market_id", "product_id", "facts_hash", "account_id");

-- CreateIndex
CREATE INDEX "product_diet_reports_market_id_account_id_reported_at_idx" ON "catalog"."product_diet_reports"("market_id", "account_id", "reported_at");

-- CreateIndex
CREATE INDEX "product_diet_reports_market_id_review_id_idx" ON "catalog"."product_diet_reports"("market_id", "review_id");

-- AddForeignKey
ALTER TABLE "catalog"."product_diet_reports" ADD CONSTRAINT "product_diet_reports_market_id_product_id_fkey" FOREIGN KEY ("market_id", "product_id") REFERENCES "catalog"."products"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."product_diet_reports" ADD CONSTRAINT "product_diet_reports_market_id_review_id_fkey" FOREIGN KEY ("market_id", "review_id") REFERENCES "catalog"."product_diet_reviews"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written (database-designer): CHECKs, insert-only triggers and grants.
ALTER TABLE "catalog"."product_diet_reports"
  ADD CONSTRAINT "product_diet_reports_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_diet_reports_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_diet_reports_facts_hash_check" CHECK ("facts_hash" ~ '^sha256:[0-9a-f]{64}$'),
  ADD CONSTRAINT "product_diet_reports_reason_check" CHECK (
    "reason" IN ('allergen-not-listed', 'allergen-listed-wrongly', 'diet-label-wrong',
      'nutrition-wrong', 'ingredients-wrong', 'other'));

CREATE TRIGGER "product_diet_reports_no_update_delete" BEFORE UPDATE OR DELETE
  ON "catalog"."product_diet_reports"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_diet_reports_no_truncate" BEFORE TRUNCATE
  ON "catalog"."product_diet_reports"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();

-- Grants (least privilege).
GRANT SELECT, INSERT ON TABLE "catalog"."product_diet_reports" TO "mondapac_app";
