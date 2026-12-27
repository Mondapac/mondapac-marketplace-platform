-- Reverses 20261225191000_dispute_lead_days. Refused once the lead days were changed: the older code knows
-- only the value of the Market file, so sellers would be shown other dates than they were given.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."dispute_cases", "commission_payouts"."market_commission_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."market_commission_versions" WHERE "setting" = 'dispute-lead-days') THEN
    RAISE EXCEPTION 'the lead days of disputes were changed: cannot go down';
  END IF;
END $$;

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

ALTER TABLE "commission_payouts"."market_commission_versions"
  DROP CONSTRAINT "market_commission_versions_value_check",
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
    END);

ALTER TABLE "commission_payouts"."dispute_cases" DROP COLUMN "seller_lead_days";
ALTER TABLE "commission_payouts"."market_commission_versions" DROP COLUMN "lead_days";
COMMIT;
