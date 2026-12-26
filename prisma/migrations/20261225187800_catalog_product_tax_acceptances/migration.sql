-- Accepted tax differences (ADR-0073 decision 8; tax section PR 1.5): an admin accepted that a
-- product carries another tax category than its catalogue category gives. A row holds the pair that
-- was judged, so the product shows as different again once either code is another one; nothing is
-- flagged on the product. Nothing is backfilled: earlier review decisions did not record the value
-- of the category they were made against. A new table only. Safety: a blocked statement fails, not
-- queues.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."product_tax_acceptances" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "tax_category_code" TEXT NOT NULL,
    "category_tax_code" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "accepted_by" UUID NOT NULL,
    "accepted_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "ended_by" UUID,
    "end_kind" TEXT,

    CONSTRAINT "product_tax_acceptances_pkey" PRIMARY KEY ("market_id","id")
);

-- AddForeignKey
ALTER TABLE "catalog"."product_tax_acceptances" ADD CONSTRAINT "product_tax_acceptances_market_id_product_id_fkey" FOREIGN KEY ("market_id", "product_id") REFERENCES "catalog"."products"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."product_tax_acceptances" ADD CONSTRAINT "product_tax_acceptances_market_id_product_id_revision_id_fkey" FOREIGN KEY ("market_id", "product_id", "revision_id") REFERENCES "catalog"."product_revisions"("market_id", "product_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: CHECKs. The application checks the codes against the Market's list.
ALTER TABLE "catalog"."product_tax_acceptances"
  ADD CONSTRAINT "product_tax_acceptances_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_tax_acceptances_tax_category_check" CHECK ("tax_category_code" ~ '^[a-z][a-z0-9_-]{0,63}$'),
  ADD CONSTRAINT "product_tax_acceptances_category_tax_check" CHECK ("category_tax_code" ~ '^[a-z][a-z0-9_-]{0,63}$'),
  ADD CONSTRAINT "product_tax_acceptances_differs_check" CHECK ("tax_category_code" <> "category_tax_code"),
  ADD CONSTRAINT "product_tax_acceptances_reason_check" CHECK (char_length("reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "product_tax_acceptances_source_check" CHECK ("source" IN ('review', 'list')),
  ADD CONSTRAINT "product_tax_acceptances_end_kind_check" CHECK ("end_kind" IN ('replaced', 'reopened')),
  ADD CONSTRAINT "product_tax_acceptances_ended_whole_check" CHECK (
    num_nonnulls("ended_at", "ended_by", "end_kind") IN (0, 3)
  ),
  ADD CONSTRAINT "product_tax_acceptances_ended_after_check" CHECK ("ended_at" >= "accepted_at");

-- One open acceptance per product, and the lookup of the filter and of a page of products.
CREATE UNIQUE INDEX "product_tax_acceptances_market_id_product_id_open_key"
  ON "catalog"."product_tax_acceptances"("market_id", "product_id") WHERE ("ended_at" IS NULL);

-- An ended row never changes, no row is deleted: for every role, the owner of the table too.
CREATE TRIGGER "product_tax_acceptances_no_delete" BEFORE DELETE
  ON "catalog"."product_tax_acceptances"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_tax_acceptances_ended_no_update" BEFORE UPDATE
  ON "catalog"."product_tax_acceptances"
  FOR EACH ROW WHEN (OLD."ended_at" IS NOT NULL) EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "product_tax_acceptances_no_truncate" BEFORE TRUNCATE
  ON "catalog"."product_tax_acceptances"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();

-- Grants (database-designer): a row is written once and ended once.
GRANT SELECT, INSERT, UPDATE ("ended_at", "ended_by", "end_kind")
  ON TABLE "catalog"."product_tax_acceptances" TO "mondapac_app";
