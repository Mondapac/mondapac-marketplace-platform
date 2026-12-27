-- Payout terms as dated settings (ADR-0077; commission and payout settings PR 3): six more settings of the
-- Market, and the same settings for one seller. The sellers' own terms of today become first versions, in
-- force from always; the old table stays as history and the application may no longer write it, so a node
-- of the release before cannot change terms that nobody reads.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "commission_payouts"."seller_setting_versions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "setting" TEXT NOT NULL,
    "number" BIGINT,
    "notice_hours" SMALLINT,
    "starts_at" TIMESTAMPTZ(6),
    "supersedes_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "scheduled_by" UUID,
    "reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "seller_setting_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_payouts"."seller_setting_starts" (
    "market_id" VARCHAR(8) NOT NULL,
    "version_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "seller_setting_starts_pkey" PRIMARY KEY ("market_id","version_id")
);

-- CreateIndex
CREATE INDEX "seller_setting_versions_market_id_starts_at_idx" ON "commission_payouts"."seller_setting_versions"("market_id", "starts_at");
CREATE UNIQUE INDEX "seller_setting_versions_market_id_seller_id_setting_id_key" ON "commission_payouts"."seller_setting_versions"("market_id", "seller_id", "setting", "id");
CREATE UNIQUE INDEX "seller_setting_versions_market_id_id_key" ON "commission_payouts"."seller_setting_versions"("market_id", "id");

-- Hand-written: value CHECKs.
ALTER TABLE "commission_payouts"."seller_setting_versions"
  ADD CONSTRAINT "seller_setting_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_setting_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- No number: the Market's value.
  ADD CONSTRAINT "seller_setting_versions_value_check" CHECK (
    CASE "setting"
      WHEN 'payout-days' THEN "number" IS NULL OR "number" BETWEEN 1 AND 127
      WHEN 'payout-time' THEN "number" IS NULL OR "number" BETWEEN 0 AND 1439
      WHEN 'payout-minimum' THEN "number" IS NULL OR "number" BETWEEN 1 AND 1000000000000
      WHEN 'payout-hold-carrier' THEN "number" IS NULL OR "number" BETWEEN 7 AND 60
      WHEN 'payout-hold-seller-click' THEN "number" IS NULL OR "number" BETWEEN 7 AND 60
      WHEN 'payout-approval' THEN "number" IS NULL OR "number" BETWEEN 0 AND 1
      ELSE false
    END),
  -- The first version has no start, no predecessor and nobody who decided it; every other has all of them.
  ADD CONSTRAINT "seller_setting_versions_first_check" CHECK (
    num_nonnulls("starts_at", "supersedes_id", "scheduled_by", "reason", "notice_hours") IN (0, 5)),
  -- The wait that was decided is the wait that was kept.
  ADD CONSTRAINT "seller_setting_versions_notice_check" CHECK (
    "notice_hours" IS NULL OR ("notice_hours" IN (0, 72, 720)
      AND "starts_at" > "created_at" + make_interval(hours => "notice_hours") AND isfinite("starts_at"))),
  ADD CONSTRAINT "seller_setting_versions_cancelled_check" CHECK (
    num_nonnulls("cancelled_at", "cancelled_by", "cancel_reason") IN (0, 3)
    AND ("cancelled_at" IS NULL OR ("starts_at" IS NOT NULL AND "cancelled_at" < "starts_at"))),
  ADD CONSTRAINT "seller_setting_versions_reasons_check" CHECK (
    char_length("reason") BETWEEN 10 AND 500 AND char_length("cancel_reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "seller_setting_versions_supersedes_fkey"
    FOREIGN KEY ("market_id", "seller_id", "setting", "supersedes_id")
    REFERENCES "commission_payouts"."seller_setting_versions"("market_id", "seller_id", "setting", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "commission_payouts"."seller_setting_starts"
  ADD CONSTRAINT "seller_setting_starts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_setting_starts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_setting_starts_market_id_version_id_fkey" FOREIGN KEY ("market_id", "version_id")
    REFERENCES "commission_payouts"."seller_setting_versions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: one first version of a seller's setting, and one uncancelled follower of a version. The
-- second index also decides between two admins who schedule at the same time.
CREATE UNIQUE INDEX "seller_setting_versions_first_key"
  ON "commission_payouts"."seller_setting_versions" ("market_id", "seller_id", "setting") WHERE "starts_at" IS NULL;
CREATE UNIQUE INDEX "seller_setting_versions_supersedes_key"
  ON "commission_payouts"."seller_setting_versions" ("supersedes_id") WHERE "cancelled_at" IS NULL;

-- Hand-written: the own terms of today, one first version for each value a seller has of its own. Nobody
-- writes the old table from here on. Copied before the triggers below, which want a change that follows a
-- first version and a decision made now.
LOCK TABLE "commission_payouts"."payout_terms_overrides" IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO "commission_payouts"."seller_setting_versions"
  ("id", "market_id", "tenant_id", "seller_id", "setting", "number", "created_at")
SELECT gen_random_uuid(), own."market_id", own."tenant_id", own."seller_id", value."setting", value."number", own."updated_at"
FROM "commission_payouts"."payout_terms_overrides" AS own
CROSS JOIN LATERAL (VALUES
  ('payout-days', own."schedule_weekdays"::bigint),
  ('payout-time', own."local_minute"::bigint),
  ('payout-minimum', own."minimum_minor"),
  ('payout-hold-carrier', own."hold_days_carrier"::bigint),
  ('payout-hold-seller-click', own."hold_days_seller_click"::bigint),
  ('payout-approval', CASE own."approval_mode" WHEN 'MANUAL' THEN 1 WHEN 'AUTO' THEN 0 END::bigint)
) AS value("setting", "number")
WHERE value."number" IS NOT NULL;
REVOKE INSERT, UPDATE, DELETE ON TABLE "commission_payouts"."payout_terms_overrides" FROM "mondapac_app";
REVOKE UPDATE ("schedule_weekdays", "local_minute", "hold_days_carrier", "hold_days_seller_click",
  "minimum_minor", "approval_mode", "version", "updated_at", "updated_by")
  ON TABLE "commission_payouts"."payout_terms_overrides" FROM "mondapac_app";

-- Hand-written: the triggers of market_commission_versions (20261225188900), for a seller's versions. A start
-- and a cancellation are checked against the clock of the database and need a minute; a version follows one
-- that has started, so a setting never has two changes waiting.
CREATE FUNCTION "commission_payouts"."guard_seller_setting_version"() RETURNS trigger LANGUAGE plpgsql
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
        SELECT 1 FROM "commission_payouts"."seller_setting_versions" AS before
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
  RAISE EXCEPTION 'commission_payouts.seller_setting_versions: this % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "seller_setting_versions_guard" BEFORE INSERT OR UPDATE OR DELETE
  ON "commission_payouts"."seller_setting_versions"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."guard_seller_setting_version"();

-- A first version is written only with the change that follows it. Alone it would change a
-- value at once and for the past, with nobody who decided it and no way to cancel it.
CREATE FUNCTION "commission_payouts"."check_first_seller_setting_version"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "commission_payouts"."seller_setting_versions" AS follower
    WHERE follower."supersedes_id" = NEW."id") THEN
    RAISE EXCEPTION 'commission_payouts.seller_setting_versions: a first version needs a change that follows it'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "seller_setting_versions_first_followed" AFTER INSERT
  ON "commission_payouts"."seller_setting_versions" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW."starts_at" IS NULL)
  EXECUTE FUNCTION "commission_payouts"."check_first_seller_setting_version"();

CREATE TRIGGER "seller_setting_versions_no_truncate" BEFORE TRUNCATE
  ON "commission_payouts"."seller_setting_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- Grants. A version is only ever cancelled; its start is recorded once. A trigger function gets none.
GRANT SELECT, INSERT, UPDATE ("cancelled_at", "cancelled_by", "cancel_reason")
  ON TABLE "commission_payouts"."seller_setting_versions" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "commission_payouts"."seller_setting_starts" TO "mondapac_app";

-- AlterTable: a new, empty column. A handful of rows, one per decision of an admin. Last, because every
-- checkout reads this table and waits from here to the end.
ALTER TABLE "commission_payouts"."market_commission_versions" ADD COLUMN "number" BIGINT;

-- Hand-written: the value CHECK as a whole. Every comparison with NULL is guarded: a CHECK that is NULL
-- passes. The most a minimum may be is a Market value, so the application checks it.
ALTER TABLE "commission_payouts"."market_commission_versions"
  DROP CONSTRAINT "market_commission_versions_value_check",
  ADD CONSTRAINT "market_commission_versions_value_check" CHECK (
    CASE "setting"
      WHEN 'general-rate' THEN "rate_bps" IS NOT NULL AND "rate_bps" BETWEEN 0 AND 3000
        AND num_nonnulls("reduction_bps", "floor_bps", "months", "lead_days", "number") = 0
      WHEN 'exclusive-customer' THEN num_nonnulls("rate_bps", "lead_days", "number") = 0
        AND (num_nonnulls("reduction_bps", "floor_bps", "months") = 0
          OR (num_nonnulls("reduction_bps", "floor_bps", "months") = 3
            AND "reduction_bps" BETWEEN 1 AND 10000 AND "floor_bps" BETWEEN 0 AND 3000
            AND "months" BETWEEN 1 AND 60))
      WHEN 'dispute-lead-days' THEN "lead_days" IS NOT NULL AND "lead_days" BETWEEN 1 AND 14
        AND num_nonnulls("rate_bps", "reduction_bps", "floor_bps", "months", "number") = 0
      ELSE "number" IS NOT NULL
        AND num_nonnulls("rate_bps", "reduction_bps", "floor_bps", "months", "lead_days") = 0
        AND CASE "setting"
          WHEN 'payout-days' THEN "number" BETWEEN 1 AND 127
          WHEN 'payout-time' THEN "number" BETWEEN 0 AND 1439
          WHEN 'payout-minimum' THEN "number" BETWEEN 1 AND 1000000000000
          WHEN 'payout-hold-carrier' THEN "number" BETWEEN 7 AND 60
          WHEN 'payout-hold-seller-click' THEN "number" BETWEEN 7 AND 60
          WHEN 'payout-approval' THEN "number" BETWEEN 0 AND 1
          ELSE false
        END
    END);

COMMIT;
