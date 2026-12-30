-- A commission difference per category (ADR-0077; commission and payout settings PR 8): points added to the
-- general rate for the products of one category, as dated versions like every other commission value.
-- A new order line and its ledger row also keep the difference their rate was worked out with.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "commission_payouts"."category_difference_versions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "difference_bps" INTEGER,
    "category_path" TEXT,
    "effect_before_bps" INTEGER,
    "effect_after_bps" INTEGER,
    "notice_hours" SMALLINT,
    "starts_at" TIMESTAMPTZ(6),
    "supersedes_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "scheduled_by" UUID,
    "reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "category_difference_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."category_difference_starts" (
    "market_id" VARCHAR(8) NOT NULL,
    "version_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_difference_starts_pkey" PRIMARY KEY ("market_id","version_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "category_difference_versions_market_id_category_id_id_key" ON "commission_payouts"."category_difference_versions"("market_id", "category_id", "id");
CREATE UNIQUE INDEX "category_difference_versions_market_id_id_key" ON "commission_payouts"."category_difference_versions"("market_id", "id");
CREATE INDEX "category_difference_versions_market_id_created_at_id_idx" ON "commission_payouts"."category_difference_versions"("market_id", "created_at" DESC, "id" DESC);

-- Hand-written: value CHECKs. A CHECK that is NULL passes, so every comparison with NULL is guarded.
ALTER TABLE "commission_payouts"."category_difference_versions"
  ADD CONSTRAINT "category_difference_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "category_difference_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- No difference of its own: the category follows the one above it.
  ADD CONSTRAINT "category_difference_versions_value_check" CHECK (
    "difference_bps" IS NULL OR "difference_bps" BETWEEN -3000 AND 3000),
  -- The first version is "none", with no start, no predecessor and nobody who decided it; every other has all.
  ADD CONSTRAINT "category_difference_versions_first_check" CHECK (
    num_nonnulls("starts_at", "supersedes_id", "scheduled_by", "reason", "notice_hours",
      "category_path", "effect_before_bps", "effect_after_bps") IN (0, 8)
    AND ("starts_at" IS NOT NULL OR "difference_bps" IS NULL)),
  ADD CONSTRAINT "category_difference_versions_path_check" CHECK (char_length("category_path") BETWEEN 1 AND 1000),
  -- What the products of the category carried until then, and carry from then on; a difference of its own is
  -- what they carry. The wait follows from the two: 30 days when it is worse for sellers, 72 hours when better.
  ADD CONSTRAINT "category_difference_versions_effect_check" CHECK (
    "starts_at" IS NULL OR ("effect_before_bps" BETWEEN -3000 AND 3000
      AND "effect_after_bps" BETWEEN -3000 AND 3000
      AND ("difference_bps" IS NULL OR "difference_bps" = "effect_after_bps"))),
  ADD CONSTRAINT "category_difference_versions_notice_check" CHECK (
    "notice_hours" IS NULL OR (isfinite("starts_at")
      AND "starts_at" > "created_at" + make_interval(hours => "notice_hours")
      AND "notice_hours" = CASE
        WHEN "effect_after_bps" > "effect_before_bps" THEN 720
        WHEN "effect_after_bps" < "effect_before_bps" THEN 72
        ELSE 0 END)),
  ADD CONSTRAINT "category_difference_versions_cancelled_check" CHECK (
    num_nonnulls("cancelled_at", "cancelled_by", "cancel_reason") IN (0, 3)
    AND ("cancelled_at" IS NULL OR ("starts_at" IS NOT NULL AND "cancelled_at" < "starts_at"))),
  ADD CONSTRAINT "category_difference_versions_reasons_check" CHECK (
    char_length("reason") BETWEEN 10 AND 500 AND char_length("cancel_reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "category_difference_versions_supersedes_fkey"
    FOREIGN KEY ("market_id", "category_id", "supersedes_id")
    REFERENCES "commission_payouts"."category_difference_versions"("market_id", "category_id", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "commission_payouts"."category_difference_starts"
  ADD CONSTRAINT "category_difference_starts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "category_difference_starts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "category_difference_starts_market_id_version_id_fkey" FOREIGN KEY ("market_id", "version_id")
    REFERENCES "commission_payouts"."category_difference_versions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: one first version of a category, and one uncancelled follower of a version. The second index
-- also decides between two admins who schedule at the same time.
CREATE UNIQUE INDEX "category_difference_versions_first_key"
  ON "commission_payouts"."category_difference_versions" ("market_id", "category_id") WHERE "starts_at" IS NULL;
CREATE UNIQUE INDEX "category_difference_versions_supersedes_key"
  ON "commission_payouts"."category_difference_versions" ("supersedes_id") WHERE "cancelled_at" IS NULL;

-- Hand-written: the triggers of seller_setting_versions (20261225191050), for a category's versions. A start
-- and a cancellation are checked against the clock of the database and need a minute; a version follows one
-- that has started, so a category never has two changes waiting.
CREATE FUNCTION "commission_payouts"."guard_category_difference_version"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  cancelling constant text[] := ARRAY['cancelled_at', 'cancelled_by', 'cancel_reason'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."cancelled_at" IS NULL
      AND NEW."created_at" BETWEEN clock_timestamp() - interval '5 minutes'
        AND clock_timestamp() + interval '1 minute' AND (
      NEW."starts_at" IS NULL
      OR (NEW."starts_at" > clock_timestamp() + interval '1 minute' AND EXISTS (
        SELECT 1 FROM "commission_payouts"."category_difference_versions" AS before
        WHERE before."id" = NEW."supersedes_id" AND before."cancelled_at" IS NULL
          AND (before."starts_at" IS NULL OR before."starts_at" <= clock_timestamp())))) THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD."cancelled_at" IS NULL AND NEW."cancelled_at" IS NOT NULL
      AND NEW."cancelled_at" BETWEEN clock_timestamp() - interval '5 minutes'
        AND clock_timestamp() + interval '1 minute'
      AND OLD."starts_at" > clock_timestamp() + interval '1 minute'
      AND to_jsonb(NEW) - cancelling = to_jsonb(OLD) - cancelling THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'commission_payouts.category_difference_versions: this % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "category_difference_versions_guard" BEFORE INSERT OR UPDATE OR DELETE
  ON "commission_payouts"."category_difference_versions"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."guard_category_difference_version"();

-- A first version is written only with the change that follows it: alone it says nothing.
CREATE FUNCTION "commission_payouts"."check_first_category_difference_version"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "commission_payouts"."category_difference_versions" AS follower
    WHERE follower."supersedes_id" = NEW."id") THEN
    RAISE EXCEPTION 'commission_payouts.category_difference_versions: a first version needs a change that follows it'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "category_difference_versions_first_followed" AFTER INSERT
  ON "commission_payouts"."category_difference_versions" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW."starts_at" IS NULL)
  EXECUTE FUNCTION "commission_payouts"."check_first_category_difference_version"();

CREATE TRIGGER "category_difference_versions_no_truncate" BEFORE TRUNCATE
  ON "commission_payouts"."category_difference_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- Grants. A version is only ever cancelled; its start is recorded once. A trigger function gets none.
GRANT SELECT, INSERT, UPDATE ("cancelled_at", "cancelled_by", "cancel_reason")
  ON TABLE "commission_payouts"."category_difference_versions" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "commission_payouts"."category_difference_starts" TO "mondapac_app";

-- AlterTable: new, empty columns, no default: no row is rewritten. Null: no difference counted, as on every
-- line placed before. Hand-written CHECKs, NOT VALID and then validated: every row is null and passes; the
-- validation still holds the lock of the ADD (accepted while the tables are small). The order lines come last: a
-- wait for the ledger must not hold them, because checkouts write there.
ALTER TABLE "commission_payouts"."ledger_entries" ADD COLUMN "category_difference_bps" INTEGER;
ALTER TABLE "commission_payouts"."ledger_entries" ADD CONSTRAINT "ledger_entries_category_difference_check" CHECK (
  "category_difference_bps" IS NULL
  OR ("kind" = 'commission' AND "category_difference_bps" BETWEEN -3000 AND 3000)) NOT VALID;
ALTER TABLE "commission_payouts"."ledger_entries" VALIDATE CONSTRAINT "ledger_entries_category_difference_check";

ALTER TABLE "ordering"."order_lines" ADD COLUMN "commission_category_difference_bps" INTEGER;
ALTER TABLE "ordering"."order_lines" ADD CONSTRAINT "order_lines_commission_category_difference_check" CHECK (
  "commission_category_difference_bps" IS NULL
  OR ("commission_rate_bps" IS NOT NULL
    AND "commission_category_difference_bps" BETWEEN -3000 AND 3000)) NOT VALID;
ALTER TABLE "ordering"."order_lines" VALIDATE CONSTRAINT "order_lines_commission_category_difference_check";

COMMIT;
