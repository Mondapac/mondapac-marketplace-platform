-- Reverses 20261225191900_settings_law_rule_buying_gate. Refused once the rule was changed, a cancelled
-- change included: versions are kept for good, and the check before knows no such rule.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "settings"."law_rule_versions" WHERE "rule" = 'buying-gate') THEN
    RAISE EXCEPTION 'settings.law_rule_versions: buying-gate was changed; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_buying_gate_check",
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'buyer-terms-notice', 'commission-tax', 'diet-reports', 'email-mark',
      'invoice-limits', 'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice',
      'seller-applications', 'seller-registration-warning', 'seller-terms-acceptance',
      'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price'));
COMMIT;
