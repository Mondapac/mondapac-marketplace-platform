-- A seller's own dispute deadline as a dated setting (ADR-0077; commission and payout settings PR 4). The
-- lead days get a column of their own on the Market's versions, and every dispute keeps the lead days it was
-- opened with, so a change never moves a date a seller was given. Both tables are small: a row per decision
-- of an admin, and a row per dispute.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- AlterTable
ALTER TABLE "commission_payouts"."dispute_cases" ADD COLUMN "seller_lead_days" INTEGER;

-- Hand-written: the disputes so far. Until now the deadline was worked out with the value of the Market file:
-- 3 days in AU, the only Market with disputes. A dispute the release before this one stores while both run has
-- none; it is read with the first value of the setting, which nobody can have changed by then. NOT NULL
-- follows in a later migration (FE-20261227-dispute-lead-days-not-null).
UPDATE "commission_payouts"."dispute_cases" SET "seller_lead_days" = 3 WHERE "market_id" = 'AU';
ALTER TABLE "commission_payouts"."dispute_cases"
  ADD CONSTRAINT "dispute_cases_seller_lead_days_check" CHECK ("seller_lead_days" BETWEEN 1 AND 14);

-- Hand-written: the guard of a case, with one more thing that never changes.
CREATE OR REPLACE FUNCTION "commission_payouts"."dispute_cases_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."dispute_id" <> OLD."dispute_id" OR NEW."market_id" <> OLD."market_id"
     OR NEW."tenant_id" <> OLD."tenant_id" OR NEW."order_id" <> OLD."order_id"
     OR NEW."provider_dispute_id" <> OLD."provider_dispute_id"
     OR NEW."amount_minor" <> OLD."amount_minor" OR NEW."currency" <> OLD."currency"
     OR NEW."opened_at" <> OLD."opened_at" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'commission_payouts.dispute_cases: the identity of a case never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- From no value to one is left open for the backfill before NOT NULL; the application may not update it.
  IF OLD."seller_lead_days" IS NOT NULL AND NEW."seller_lead_days" IS DISTINCT FROM OLD."seller_lead_days" THEN
    RAISE EXCEPTION 'commission_payouts.dispute_cases: the lead days of a case never change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."last_synced_version" < OLD."last_synced_version" THEN
    RAISE EXCEPTION 'commission_payouts.dispute_cases: an older read never replaces a newer one'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (OLD."funds_withdrawn" AND NOT NEW."funds_withdrawn")
     OR (OLD."funds_reinstated" AND NOT NEW."funds_reinstated")
     OR (OLD."closed" AND NOT NEW."closed") THEN
    RAISE EXCEPTION 'commission_payouts.dispute_cases: a flag only moves from false to true'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (OLD."funds_withdrawn_at" IS NOT NULL AND NEW."funds_withdrawn_at" IS DISTINCT FROM OLD."funds_withdrawn_at")
     OR (OLD."funds_reinstated_at" IS NOT NULL AND NEW."funds_reinstated_at" IS DISTINCT FROM OLD."funds_reinstated_at")
     OR (OLD."closed_at" IS NOT NULL AND NEW."closed_at" IS DISTINCT FROM OLD."closed_at") THEN
    RAISE EXCEPTION 'commission_payouts.dispute_cases: a recorded instant never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."outcome" IS NOT NULL AND NEW."outcome" IS DISTINCT FROM OLD."outcome" THEN
    RAISE EXCEPTION 'commission_payouts.dispute_cases: a closed outcome stays'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

-- The settings come last: every checkout reads this table, so it is locked only when nothing is left to wait for.
ALTER TABLE "commission_payouts"."market_commission_versions" ADD COLUMN "lead_days" INTEGER;

-- Hand-written: the value CHECK as a whole, with the new setting. Every comparison with NULL is guarded.
ALTER TABLE "commission_payouts"."market_commission_versions"
  DROP CONSTRAINT "market_commission_versions_value_check",
  ADD CONSTRAINT "market_commission_versions_value_check" CHECK (
    CASE "setting"
      WHEN 'general-rate' THEN "rate_bps" IS NOT NULL AND "rate_bps" BETWEEN 0 AND 3000
        AND num_nonnulls("reduction_bps", "floor_bps", "months", "lead_days") = 0
      WHEN 'exclusive-customer' THEN "rate_bps" IS NULL AND "lead_days" IS NULL
        AND (num_nonnulls("reduction_bps", "floor_bps", "months") = 0
          OR (num_nonnulls("reduction_bps", "floor_bps", "months") = 3
            AND "reduction_bps" BETWEEN 1 AND 10000 AND "floor_bps" BETWEEN 0 AND 3000
            AND "months" BETWEEN 1 AND 60))
      WHEN 'dispute-lead-days' THEN "lead_days" IS NOT NULL AND "lead_days" BETWEEN 1 AND 14
        AND num_nonnulls("rate_bps", "reduction_bps", "floor_bps", "months") = 0
      ELSE false
    END);

COMMIT;
