-- The law rule `accounting-packages` (ADR-0076; accounting 3.2): how many years the files of the month end
-- packages are kept, from the day each was made. The limits are the registry's in
-- modules/settings/domain/law-rules.ts. The list of names is replaced; the checks of the other rules stay. It can be
-- put on hold like every retention rule. Checked at once: the two tables hold a handful of rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('accounting-packages', 'area-waiting-list', 'behaviour', 'buyer-terms-notice',
      'buying-gate', 'commission-returned', 'commission-tax', 'diet-reports', 'email-mark',
      'invoice-limits', 'marketing-mail', 'own-tax-costs', 'plan-notice', 'platform-discount-tax',
      'points-notice', 'seller-applications', 'seller-registration-warning', 'seller-terms-acceptance',
      'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price')),
  ADD CONSTRAINT "law_rule_versions_accounting_packages_check" CHECK (
    CASE WHEN "rule" <> 'accounting-packages' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'years' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'years', 5, 20)
    END);
ALTER TABLE "settings"."law_rule_holds"
  DROP CONSTRAINT "law_rule_holds_rule_check",
  ADD CONSTRAINT "law_rule_holds_rule_check" CHECK ("rule" IN ('accounting-packages', 'area-waiting-list',
    'tax-status-evidence', 'seller-applications', 'email-mark', 'sign-in-records',
    'unverified-accounts', 'behaviour', 'diet-reports'));
COMMIT;
