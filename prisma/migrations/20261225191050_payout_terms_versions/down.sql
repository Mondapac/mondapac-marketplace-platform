-- Reverses 20261225191050_payout_terms_versions. Refused once an admin decided anything with it: the release
-- before reads the Market file and the old table only, and would go back to their values.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."market_commission_versions", "commission_payouts"."seller_setting_versions",
  "commission_payouts"."seller_setting_starts" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."market_commission_versions" WHERE "number" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM "commission_payouts"."seller_setting_versions" WHERE "starts_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'payout terms were changed as dated settings: cannot go down';
  END IF;
END $$;

REVOKE ALL ON TABLE "commission_payouts"."seller_setting_starts" FROM "mondapac_app";
REVOKE ALL ON TABLE "commission_payouts"."seller_setting_versions" FROM "mondapac_app";
DROP TABLE "commission_payouts"."seller_setting_starts";
DROP TABLE "commission_payouts"."seller_setting_versions";
DROP FUNCTION "commission_payouts"."guard_seller_setting_version"();
DROP FUNCTION "commission_payouts"."check_first_seller_setting_version"();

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
ALTER TABLE "commission_payouts"."market_commission_versions" DROP COLUMN "number";

-- As 20261027140000 granted it.
GRANT SELECT, INSERT, DELETE,
  UPDATE ("schedule_weekdays", "local_minute", "hold_days_carrier", "hold_days_seller_click",
    "minimum_minor", "approval_mode", "version", "updated_at", "updated_by")
  ON TABLE "commission_payouts"."payout_terms_overrides" TO "mondapac_app";
COMMIT;
