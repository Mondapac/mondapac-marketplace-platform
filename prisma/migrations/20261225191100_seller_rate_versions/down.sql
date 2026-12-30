-- Reverses 20261225191100_seller_rate_versions. Refused once an admin decided a rate with it: the release
-- before reads the old table only, and would go back to its rates.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."seller_setting_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."seller_setting_versions"
    WHERE "setting" = 'commission-rate' AND "starts_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'a seller''s commission rate was changed as a dated setting: cannot go down';
  END IF;
END $$;

-- The copies of the old table, which still has them.
ALTER TABLE "commission_payouts"."seller_setting_versions" DISABLE TRIGGER "seller_setting_versions_guard";
DELETE FROM "commission_payouts"."seller_setting_versions" WHERE "setting" = 'commission-rate';
ALTER TABLE "commission_payouts"."seller_setting_versions" ENABLE TRIGGER "seller_setting_versions_guard";

ALTER TABLE "commission_payouts"."seller_setting_versions"
  DROP CONSTRAINT "seller_setting_versions_value_check",
  ADD CONSTRAINT "seller_setting_versions_value_check" CHECK (
    CASE "setting"
      WHEN 'payout-days' THEN "number" IS NULL OR "number" BETWEEN 1 AND 127
      WHEN 'payout-time' THEN "number" IS NULL OR "number" BETWEEN 0 AND 1439
      WHEN 'payout-minimum' THEN "number" IS NULL OR "number" BETWEEN 1 AND 1000000000000
      WHEN 'payout-hold-carrier' THEN "number" IS NULL OR "number" BETWEEN 7 AND 60
      WHEN 'payout-hold-seller-click' THEN "number" IS NULL OR "number" BETWEEN 7 AND 60
      WHEN 'payout-approval' THEN "number" IS NULL OR "number" BETWEEN 0 AND 1
      ELSE false
    END);

-- As 20261014134357 granted it.
GRANT INSERT, DELETE, UPDATE ("rate_bps", "updated_at", "updated_by")
  ON TABLE "commission_payouts"."seller_commission_rates" TO "mondapac_app";
COMMIT;
