-- The Market's commission values as dated versions (ADR-0077; commission and payout settings PR 1).
-- A new, empty table: without a row the Market file's values hold, as before. Nothing writes it yet.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "commission_payouts"."market_commission_versions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "setting" TEXT NOT NULL,
    "rate_bps" INTEGER,
    "reduction_bps" INTEGER,
    "floor_bps" INTEGER,
    "months" INTEGER,
    "starts_at" TIMESTAMPTZ(6),
    "supersedes_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "scheduled_by" UUID,
    "reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "market_commission_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "market_commission_versions_market_id_setting_id_key"
  ON "commission_payouts"."market_commission_versions"("market_id", "setting", "id");

-- Hand-written: value CHECKs. Every comparison with NULL is guarded: a CHECK that is NULL passes.
ALTER TABLE "commission_payouts"."market_commission_versions"
  ADD CONSTRAINT "market_commission_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "market_commission_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "market_commission_versions_value_check" CHECK (
    CASE "setting"
      WHEN 'general-rate' THEN "rate_bps" IS NOT NULL AND "rate_bps" BETWEEN 0 AND 3000
        AND num_nonnulls("reduction_bps", "floor_bps", "months") = 0
      WHEN 'exclusive-customer' THEN "rate_bps" IS NULL
        AND (num_nonnulls("reduction_bps", "floor_bps", "months") = 0
          OR (num_nonnulls("reduction_bps", "floor_bps", "months") = 3
            AND "reduction_bps" BETWEEN 1 AND 10000 AND "floor_bps" BETWEEN 0 AND 3000
            AND "months" BETWEEN 1 AND 60))
      ELSE false
    END),
  -- The first version has no start, no predecessor and nobody who decided it; every other has all of them.
  ADD CONSTRAINT "market_commission_versions_first_check" CHECK (
    num_nonnulls("starts_at", "supersedes_id", "scheduled_by", "reason") IN (0, 4)),
  ADD CONSTRAINT "market_commission_versions_never_backdated_check" CHECK (
    "starts_at" > "created_at" AND isfinite("starts_at")),
  ADD CONSTRAINT "market_commission_versions_cancelled_check" CHECK (
    num_nonnulls("cancelled_at", "cancelled_by", "cancel_reason") IN (0, 3)
    AND ("cancelled_at" IS NULL OR ("starts_at" IS NOT NULL AND "cancelled_at" < "starts_at"))),
  ADD CONSTRAINT "market_commission_versions_reasons_check" CHECK (
    char_length("reason") BETWEEN 10 AND 500 AND char_length("cancel_reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "market_commission_versions_supersedes_fkey"
    FOREIGN KEY ("market_id", "setting", "supersedes_id")
    REFERENCES "commission_payouts"."market_commission_versions"("market_id", "setting", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: one first version of a setting, and one uncancelled follower of a version. The second
-- index also decides between two admins who schedule at the same time.
CREATE UNIQUE INDEX "market_commission_versions_first_key"
  ON "commission_payouts"."market_commission_versions" ("market_id", "setting") WHERE "starts_at" IS NULL;
CREATE UNIQUE INDEX "market_commission_versions_supersedes_key"
  ON "commission_payouts"."market_commission_versions" ("supersedes_id") WHERE "cancelled_at" IS NULL;

-- Hand-written: what may happen to a version, for every role, the owner included. A start and a
-- cancellation are checked against the clock of the database and need a minute: a decision commits a few
-- seconds after this check, and an order must never carry a version that was then cancelled. The time of
-- a decision is about now (as in tax), because the waiting times are judged from it afterwards.
CREATE FUNCTION "commission_payouts"."guard_market_commission_version"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  cancelling constant text[] := ARRAY['cancelled_at', 'cancelled_by', 'cancel_reason'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."cancelled_at" IS NULL
      AND NEW."created_at" BETWEEN clock_timestamp() - interval '5 minutes'
        AND clock_timestamp() + interval '1 minute' AND (
      NEW."starts_at" IS NULL
      -- It follows a version that has started, so a setting never has two changes waiting.
      OR (NEW."starts_at" > clock_timestamp() + interval '1 minute' AND EXISTS (
        SELECT 1 FROM "commission_payouts"."market_commission_versions" AS before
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
  RAISE EXCEPTION 'commission_payouts.market_commission_versions: this % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "market_commission_versions_guard" BEFORE INSERT OR UPDATE OR DELETE
  ON "commission_payouts"."market_commission_versions"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."guard_market_commission_version"();

-- Hand-written: a first version is written only with the change that follows it. Alone it would change a
-- value at once and for the past, with nobody who decided it and no way to cancel it.
CREATE FUNCTION "commission_payouts"."check_first_market_commission_version"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "commission_payouts"."market_commission_versions" AS follower
    WHERE follower."supersedes_id" = NEW."id") THEN
    RAISE EXCEPTION 'commission_payouts.market_commission_versions: a first version needs a change that follows it'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "market_commission_versions_first_followed" AFTER INSERT
  ON "commission_payouts"."market_commission_versions" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW."starts_at" IS NULL)
  EXECUTE FUNCTION "commission_payouts"."check_first_market_commission_version"();

CREATE TRIGGER "market_commission_versions_no_truncate" BEFORE TRUNCATE
  ON "commission_payouts"."market_commission_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- Grants (database-designer). A trigger function gets none (platform.md 10.2).
GRANT SELECT, INSERT, UPDATE ("cancelled_at", "cancelled_by", "cancel_reason")
  ON TABLE "commission_payouts"."market_commission_versions" TO "mondapac_app";

COMMIT;
