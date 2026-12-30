-- Reverses 20261225194010_settings_law_rule_accounting_packages. Refused once the rule was changed or put on
-- hold, a cancelled change included: versions and holds are kept for good, and the checks before know no such rule.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions", "settings"."law_rule_holds" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "settings"."law_rule_versions" WHERE "rule" = 'accounting-packages')
    OR EXISTS (SELECT 1 FROM "settings"."law_rule_holds" WHERE "rule" = 'accounting-packages') THEN
    RAISE EXCEPTION 'settings: accounting-packages was changed or put on hold; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "settings"."law_rule_holds"
  DROP CONSTRAINT "law_rule_holds_rule_check",
  ADD CONSTRAINT "law_rule_holds_rule_check" CHECK ("rule" IN ('area-waiting-list',
    'tax-status-evidence', 'seller-applications', 'email-mark', 'sign-in-records',
    'unverified-accounts', 'behaviour', 'diet-reports'));
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_accounting_packages_check",
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'buyer-terms-notice', 'buying-gate',
      'commission-returned', 'commission-tax', 'diet-reports', 'email-mark', 'invoice-limits',
      'marketing-mail', 'own-tax-costs', 'plan-notice', 'platform-discount-tax', 'points-notice',
      'seller-applications', 'seller-registration-warning', 'seller-terms-acceptance', 'sign-in-records',
      'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price'));
COMMIT;
