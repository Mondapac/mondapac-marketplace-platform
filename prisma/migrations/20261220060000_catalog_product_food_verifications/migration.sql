-- Diet and allergen plan, DA2 part 4: the "last verified" date of a product's food facts
-- (catalog.product_food_verifications), one row per product. New table, empty; no backfill (a row
-- is written at the next publish of a product's food facts, or when the seller confirms them).
-- Lock order: this table only (one conditional write per unit).
SET lock_timeout = '5s';
SET statement_timeout = '60s';
-- CreateTable
CREATE TABLE "catalog"."product_food_verifications" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "facts_hash" TEXT NOT NULL,
    "verified_at" TIMESTAMPTZ(6) NOT NULL,
    "source" TEXT NOT NULL,
    "account_id" UUID,
    "reminded_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "product_food_verifications_pkey" PRIMARY KEY ("market_id","product_id")
);

-- CreateIndex
CREATE INDEX "product_food_verifications_market_id_verified_at_idx" ON "catalog"."product_food_verifications"("market_id", "verified_at");

-- AddForeignKey
ALTER TABLE "catalog"."product_food_verifications" ADD CONSTRAINT "product_food_verifications_market_id_product_id_fkey" FOREIGN KEY ("market_id", "product_id") REFERENCES "catalog"."products"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written (database-designer): CHECKs, no DELETE and grants.
ALTER TABLE "catalog"."product_food_verifications"
  ADD CONSTRAINT "product_food_verifications_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_food_verifications_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_food_verifications_facts_hash_check" CHECK ("facts_hash" ~ '^sha256:[0-9a-f]{64}$'),
  ADD CONSTRAINT "product_food_verifications_source_check" CHECK (
    ("source" = 'publish' AND "account_id" IS NULL)
    OR ("source" = 'confirm' AND "account_id" IS NOT NULL)),
  ADD CONSTRAINT "product_food_verifications_reminded_check" CHECK (
    "reminded_at" IS NULL OR "reminded_at" >= "verified_at"),
  ADD CONSTRAINT "product_food_verifications_version_check" CHECK ("version" >= 1);

CREATE TRIGGER "product_food_verifications_no_delete" BEFORE DELETE
  ON "catalog"."product_food_verifications"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_food_verifications_no_truncate" BEFORE TRUNCATE
  ON "catalog"."product_food_verifications"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();

-- Grants (least privilege): the product and the Market never move.
GRANT SELECT, INSERT ON TABLE "catalog"."product_food_verifications" TO "mondapac_app";
GRANT UPDATE ("facts_hash", "verified_at", "source", "account_id", "reminded_at", "version")
  ON TABLE "catalog"."product_food_verifications" TO "mondapac_app";
