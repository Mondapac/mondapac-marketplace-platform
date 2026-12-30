-- A seller's own commission rate as a dated setting (ADR-0077; commission and payout settings PR 5). The rates
-- of today become first versions, in force from always; the old table stays as history and the application
-- may no longer write it, so a node of the release before cannot change a rate that nobody reads.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- Hand-written: the value CHECK of 20261225191050 with one more setting, in basis points.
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
      WHEN 'commission-rate' THEN "number" IS NULL OR "number" BETWEEN 0 AND 3000
      ELSE false
    END);

-- Hand-written: one first version for each seller with a rate of its own. The two triggers want a decision
-- made now and a change that follows it, which these copies are not: off for this one statement, under the
-- table lock the ALTER takes until COMMIT.
LOCK TABLE "commission_payouts"."seller_commission_rates" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE "commission_payouts"."seller_setting_versions"
  DISABLE TRIGGER "seller_setting_versions_guard",
  DISABLE TRIGGER "seller_setting_versions_first_followed";
INSERT INTO "commission_payouts"."seller_setting_versions"
  ("id", "market_id", "tenant_id", "seller_id", "setting", "number", "created_at")
SELECT gen_random_uuid(), "market_id", "tenant_id", "seller_id", 'commission-rate', "rate_bps", "updated_at"
FROM "commission_payouts"."seller_commission_rates";
ALTER TABLE "commission_payouts"."seller_setting_versions"
  ENABLE TRIGGER "seller_setting_versions_guard",
  ENABLE TRIGGER "seller_setting_versions_first_followed";

REVOKE INSERT, DELETE, UPDATE ("rate_bps", "updated_at", "updated_by")
  ON TABLE "commission_payouts"."seller_commission_rates" FROM "mondapac_app";

COMMIT;
