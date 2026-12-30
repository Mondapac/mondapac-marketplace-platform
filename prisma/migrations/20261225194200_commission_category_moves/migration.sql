-- A product moved to a category with a higher commission pays the old one for 30 more days (ADR-0077): what
-- each Offer pays by, and the changes its seller was told of. Two new, empty tables; nothing else changes.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "commission_payouts"."offer_categories" (
    "market_id" VARCHAR(8) NOT NULL,
    "offer_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "path" UUID[],
    "names" TEXT[],
    "category_since" UUID,
    "move_id" UUID,
    "moved_path" UUID[],

    CONSTRAINT "offer_categories_pkey" PRIMARY KEY ("market_id","offer_id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."category_moves" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "from_category" TEXT NOT NULL,
    "to_category" TEXT NOT NULL,
    "before_bps" INTEGER NOT NULL,
    "after_bps" INTEGER NOT NULL,
    "products" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_told" BOOLEAN,

    CONSTRAINT "category_moves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "offer_categories_market_id_move_id_idx" ON "commission_payouts"."offer_categories"("market_id", "move_id");
CREATE INDEX "category_moves_market_id_starts_at_idx" ON "commission_payouts"."category_moves"("market_id", "starts_at");
CREATE UNIQUE INDEX "category_moves_market_id_id_key" ON "commission_payouts"."category_moves"("market_id", "id");

-- AddForeignKey
ALTER TABLE "commission_payouts"."offer_categories" ADD CONSTRAINT "offer_categories_market_id_move_id_fkey" FOREIGN KEY ("market_id", "move_id") REFERENCES "commission_payouts"."category_moves"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: value CHECKs. A CHECK that is NULL passes, so the arrays are compared after a NULL test.
ALTER TABLE "commission_payouts"."offer_categories"
  ADD CONSTRAINT "offer_categories_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "offer_categories_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "offer_categories_path_check" CHECK (
    "path" IS NOT NULL AND "names" IS NOT NULL
    AND cardinality("path") BETWEEN 1 AND 200 AND cardinality("names") = cardinality("path")
    AND array_position("path", NULL) IS NULL AND array_position("names", NULL) IS NULL),
  ADD CONSTRAINT "offer_categories_moved_path_check" CHECK (
    "moved_path" IS NOT NULL AND cardinality("moved_path") <= 200
    AND array_position("moved_path", NULL) IS NULL
    AND ("move_id" IS NULL) = (cardinality("moved_path") = 0));

ALTER TABLE "commission_payouts"."category_moves"
  ADD CONSTRAINT "category_moves_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "category_moves_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "category_moves_names_check" CHECK (
    char_length("from_category") BETWEEN 1 AND 1000 AND char_length("to_category") BETWEEN 1 AND 1000),
  ADD CONSTRAINT "category_moves_points_check" CHECK (
    "before_bps" BETWEEN -3000 AND 3000 AND "after_bps" BETWEEN -3000 AND 3000),
  ADD CONSTRAINT "category_moves_products_check" CHECK ("products" >= 1),
  -- Sellers are told 30 days ahead.
  ADD CONSTRAINT "category_moves_notice_check" CHECK (
    isfinite("created_at") AND isfinite("starts_at")
    AND "starts_at" >= "created_at" + make_interval(hours => 720)),
  ADD CONSTRAINT "category_moves_cancelled_check" CHECK (
    ("cancelled_at" IS NULL) = ("cancelled_told" IS NULL)
    AND ("cancelled_at" IS NULL OR ("cancelled_at" >= "created_at" AND "cancelled_at" < "starts_at")));

-- Hand-written: what a seller was told is never written again; a change is cancelled once.
CREATE FUNCTION "commission_payouts"."guard_category_move"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  cancelling constant text[] := ARRAY['cancelled_at', 'cancelled_told'];
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."cancelled_at" IS NULL AND NEW."cancelled_at" IS NOT NULL
    AND to_jsonb(NEW) - cancelling = to_jsonb(OLD) - cancelling THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'commission_payouts.category_moves: this % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "category_moves_guard" BEFORE UPDATE OR DELETE ON "commission_payouts"."category_moves"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."guard_category_move"();
CREATE TRIGGER "category_moves_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."category_moves"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- Grants. A row of an Offer is taken out and written again, never updated. A trigger function gets none.
GRANT SELECT, INSERT, DELETE ON TABLE "commission_payouts"."offer_categories" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("cancelled_at", "cancelled_told")
  ON TABLE "commission_payouts"."category_moves" TO "mondapac_app";

COMMIT;
