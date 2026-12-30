-- The law and tax rule `buying-gate` (ADR-0073 decisions 3.4 and 3.8; ADR-0076): whether a seller whose
-- indirect-tax status is not settled is closed for buying, and what a later difference with the register
-- does. Both values are options of the registry in modules/settings/domain/law-rules.ts and nothing else.
-- The list of names is replaced; the checks of the other rules stay.
-- Checked at once: the table holds a handful of rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'buyer-terms-notice', 'buying-gate', 'commission-tax', 'diet-reports',
      'email-mark', 'invoice-limits', 'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice',
      'seller-applications', 'seller-registration-warning', 'seller-terms-acceptance',
      'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price')),
  ADD CONSTRAINT "law_rule_versions_buying_gate_check" CHECK (
    "rule" <> 'buying-gate' OR "values" IN (
      '{"gate": "off", "difference": "warn"}'::jsonb, '{"gate": "off", "difference": "close"}'::jsonb,
      '{"gate": "on", "difference": "warn"}'::jsonb, '{"gate": "on", "difference": "close"}'::jsonb));
COMMIT;
