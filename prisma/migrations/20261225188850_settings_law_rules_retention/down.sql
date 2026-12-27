-- Reverses 20261225188850_settings_law_rules_retention. Refused once a hold was ever decided or a version
-- of one of its rules exists, cancelled ones too: both are the record of a legal decision.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions", "settings"."law_rule_holds" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "settings"."law_rule_holds") OR EXISTS (
    SELECT 1 FROM "settings"."law_rule_versions" WHERE "rule" IN ('seller-applications', 'email-mark',
      'sign-in-records', 'unverified-accounts', 'behaviour', 'diet-reports')
  ) THEN
    RAISE EXCEPTION 'settings: a retention rule was decided; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "settings"."law_rule_holds";
DROP FUNCTION "settings"."guard_law_rule_hold"();

ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_seller_applications_check",
  DROP CONSTRAINT "law_rule_versions_email_mark_check",
  DROP CONSTRAINT "law_rule_versions_sign_in_records_check",
  DROP CONSTRAINT "law_rule_versions_unverified_accounts_check",
  DROP CONSTRAINT "law_rule_versions_behaviour_check",
  DROP CONSTRAINT "law_rule_versions_diet_reports_check",
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('invoice-limits', 'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice',
      'tax-status-evidence', 'tax-year', 'was-price'));

CREATE OR REPLACE FUNCTION "catalog"."product_diet_reports_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Only erasure makes an account id NULL: a new report always names its buyer.
    IF NEW."account_id" IS NULL THEN
      RAISE EXCEPTION 'catalog.product_diet_reports: a new report names its account'
        USING ERRCODE = 'not_null_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Account erasure only: the account id goes, every other column (also one added later)
    -- stays as it was.
    IF OLD."account_id" IS NOT NULL AND NEW."account_id" IS NULL
       AND (to_jsonb(NEW) - 'account_id') = (to_jsonb(OLD) - 'account_id') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'catalog.product_diet_reports: only the erasure of account_id may change a report'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- DELETE: the retention purge only, for a report older than two years.
  IF OLD."reported_at" < now() - interval '2 years' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'catalog.product_diet_reports: a report is kept for two years'
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

COMMIT;
