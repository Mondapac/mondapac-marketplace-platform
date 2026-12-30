-- Reverses 20261225193800_settings_law_rule_own_tax_costs. Refused once the rule was changed, a cancelled
-- change included: versions are kept for good, and the check before knows no such rule.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "settings"."law_rule_versions" WHERE "rule" = 'own-tax-costs') THEN
    RAISE EXCEPTION 'settings.law_rule_versions: own-tax-costs was changed; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_own_tax_costs_check",
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'buyer-terms-notice', 'buying-gate', 'commission-returned',
      'commission-tax', 'diet-reports', 'email-mark', 'invoice-limits', 'marketing-mail', 'plan-notice',
      'platform-discount-tax', 'points-notice', 'seller-applications', 'seller-registration-warning',
      'seller-terms-acceptance', 'sign-in-records', 'tax-status-evidence', 'tax-year',
      'unverified-accounts', 'was-price'));
COMMIT;
