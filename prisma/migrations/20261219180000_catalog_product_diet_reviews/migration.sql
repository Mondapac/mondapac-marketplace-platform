-- Diet and allergen plan, DA2 part 1: the Diet review queue (catalog.product_diet_reviews), the
-- food facts of published products an admin checks by hand. New table, empty; no backfill (the
-- queue fills as products are published from now on). Lock order of a unit: this table only (the
-- intake and a decision each lock one row; the partial unique serializes two intakes of a product).
SET lock_timeout = '5s';
SET statement_timeout = '60s';
-- CreateTable
CREATE TABLE "catalog"."product_diet_reviews" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "owner_seller_id" UUID,
    "revision_id" UUID NOT NULL,
    "facts_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reasons" TEXT[],
    "opened_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by_account_id" UUID,
    "reject_reason" TEXT,
    "note" TEXT,
    "version" INTEGER NOT NULL,

    CONSTRAINT "product_diet_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_diet_reviews_market_id_status_opened_at_id_idx" ON "catalog"."product_diet_reviews"("market_id", "status", "opened_at", "id");

-- CreateIndex
CREATE INDEX "product_diet_reviews_market_id_opened_at_id_idx" ON "catalog"."product_diet_reviews"("market_id", "opened_at", "id");

-- CreateIndex
CREATE INDEX "product_diet_reviews_market_id_owner_seller_id_opened_at_id_idx" ON "catalog"."product_diet_reviews"("market_id", "owner_seller_id", "opened_at", "id");

-- CreateIndex
CREATE INDEX "product_diet_reviews_market_id_product_id_facts_hash_idx" ON "catalog"."product_diet_reviews"("market_id", "product_id", "facts_hash");

-- AddForeignKey
ALTER TABLE "catalog"."product_diet_reviews" ADD CONSTRAINT "product_diet_reviews_market_id_product_id_fkey" FOREIGN KEY ("market_id", "product_id") REFERENCES "catalog"."products"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."product_diet_reviews" ADD CONSTRAINT "product_diet_reviews_market_id_product_id_revision_id_fkey" FOREIGN KEY ("market_id", "product_id", "revision_id") REFERENCES "catalog"."product_revisions"("market_id", "product_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written (database-designer): CHECKs, the open-row partial unique, the guard and grants.
ALTER TABLE "catalog"."product_diet_reviews"
  ADD CONSTRAINT "product_diet_reviews_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_diet_reviews_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_diet_reviews_facts_hash_check" CHECK ("facts_hash" ~ '^sha256:[0-9a-f]{64}$'),
  ADD CONSTRAINT "product_diet_reviews_status_check" CHECK (
    "status" IN ('open', 'approved', 'rejected', 'superseded')),
  -- Non-empty, no NULL, known codes; the guard refuses a duplicate.
  ADD CONSTRAINT "product_diet_reviews_reasons_check" CHECK (
    "reasons" IS NOT NULL
    AND array_position("reasons", NULL) IS NULL
    AND cardinality("reasons") BETWEEN 1 AND 7
    AND "reasons" <@ ARRAY['legal-claim', 'high-risk-allergen', 'animal-free-claim', 'energy-mismatch', 'sample',
      'buyer-report', 'label-mismatch']::text[]),
  ADD CONSTRAINT "product_diet_reviews_decided_check" CHECK (
    CASE "status"
      WHEN 'open' THEN "decided_at" IS NULL AND "decided_by_account_id" IS NULL
        AND "reject_reason" IS NULL AND "note" IS NULL
      WHEN 'approved' THEN "decided_at" IS NOT NULL AND "decided_by_account_id" IS NOT NULL
        AND "reject_reason" IS NULL
      WHEN 'rejected' THEN "decided_at" IS NOT NULL AND "decided_by_account_id" IS NOT NULL
        AND "reject_reason" IS NOT NULL
      ELSE "decided_at" IS NOT NULL AND "decided_by_account_id" IS NULL
        AND "reject_reason" IS NULL AND "note" IS NULL
    END),
  ADD CONSTRAINT "product_diet_reviews_reject_reason_check" CHECK (
    "reject_reason" IS NULL OR "reject_reason" IN ('label-photo-missing', 'label-photo-unreadable',
      'differs-from-label', 'claim-not-supported', 'other')),
  ADD CONSTRAINT "product_diet_reviews_note_check" CHECK (
    "note" IS NULL OR char_length("note") BETWEEN 1 AND 2000),
  ADD CONSTRAINT "product_diet_reviews_times_check" CHECK (
    "updated_at" >= "opened_at" AND ("decided_at" IS NULL OR "decided_at" >= "opened_at")),
  ADD CONSTRAINT "product_diet_reviews_version_check" CHECK ("version" >= 1);

-- At most one open row per product.
CREATE UNIQUE INDEX "product_diet_reviews_open_product_key"
  ON "catalog"."product_diet_reviews"("market_id", "product_id") WHERE "status" = 'open';
-- The decided tabs sorted by the decision (decided_at is never null there).
CREATE INDEX "product_diet_reviews_decided_idx"
  ON "catalog"."product_diet_reviews"("market_id", "status", "decided_at", "opened_at", "id")
  WHERE "status" <> 'open';

-- Born open at version 1; while open only reasons are added (the old ones kept, each once);
-- decided once (open -> approved | rejected | superseded); version +1 per UPDATE; never deleted.
-- Data design 5.1 rules (SECURITY INVOKER, pinned path).
CREATE FUNCTION "catalog"."product_diet_reviews_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'catalog.product_diet_reviews: DELETE is not allowed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.updated_at < statement_timestamp() - interval '5 minutes'
     OR NEW.updated_at > statement_timestamp() + interval '5 minutes' THEN
    RAISE EXCEPTION 'catalog.product_diet_reviews: updated_at outside tolerance' USING ERRCODE = 'check_violation';
  END IF;
  IF cardinality(ARRAY(SELECT DISTINCT unnest(NEW.reasons))) <> cardinality(NEW.reasons) THEN
    RAISE EXCEPTION 'catalog.product_diet_reviews: a reason is listed once' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' OR NEW.version <> 1 OR NEW.updated_at <> NEW.opened_at THEN
      RAISE EXCEPTION 'catalog.product_diet_reviews: a row is inserted open at version 1' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.market_id, NEW.tenant_id, NEW.product_id, NEW.owner_seller_id, NEW.revision_id,
      NEW.facts_hash, NEW.opened_at)
     IS DISTINCT FROM
     (OLD.id, OLD.market_id, OLD.tenant_id, OLD.product_id, OLD.owner_seller_id, OLD.revision_id,
      OLD.facts_hash, OLD.opened_at) THEN
    RAISE EXCEPTION 'catalog.product_diet_reviews: immutable column changed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'catalog.product_diet_reviews: version must rise by one' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'catalog.product_diet_reviews: a decided row never changes' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'open' THEN
    IF NOT (OLD.reasons <@ NEW.reasons) OR cardinality(NEW.reasons) <= cardinality(OLD.reasons) THEN
      RAISE EXCEPTION 'catalog.product_diet_reviews: an open row only gains reasons' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.reasons IS DISTINCT FROM OLD.reasons THEN
    RAISE EXCEPTION 'catalog.product_diet_reviews: a decision changes no reason' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.decided_at < statement_timestamp() - interval '5 minutes'
     OR NEW.decided_at > statement_timestamp() + interval '5 minutes' THEN
    RAISE EXCEPTION 'catalog.product_diet_reviews: decided_at outside tolerance' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "product_diet_reviews_guard" BEFORE INSERT OR UPDATE OR DELETE
  ON "catalog"."product_diet_reviews"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."product_diet_reviews_guard"();
CREATE TRIGGER "product_diet_reviews_no_truncate" BEFORE TRUNCATE
  ON "catalog"."product_diet_reviews"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();

-- Grants (least privilege).
GRANT SELECT, INSERT ON TABLE "catalog"."product_diet_reviews" TO "mondapac_app";
GRANT UPDATE ("status", "reasons", "updated_at", "decided_at", "decided_by_account_id",
  "reject_reason", "note", "version")
  ON TABLE "catalog"."product_diet_reviews" TO "mondapac_app";
