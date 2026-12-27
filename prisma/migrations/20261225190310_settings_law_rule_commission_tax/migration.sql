-- The law and tax rule `commission-tax` (ADR-0073 decision 7; ADR-0076): whether the tax on Mondapac's
-- commission is added to the commission or is inside it. Its value is one of the options of the registry in
-- modules/settings/domain/law-rules.ts and nothing else. The list of names is replaced; the checks of the
-- other rules stay. Checked at once: the table holds a handful of rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'commission-tax', 'diet-reports', 'email-mark',
      'invoice-limits', 'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice',
      'seller-applications', 'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts',
      'was-price')),
  ADD CONSTRAINT "law_rule_versions_commission_tax_check" CHECK (
    "rule" <> 'commission-tax' OR "values" IN (
      '{"commissionTax": "on-top"}'::jsonb, '{"commissionTax": "included"}'::jsonb));
COMMIT;
