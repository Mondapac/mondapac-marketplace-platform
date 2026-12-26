-- The law and tax rule `platform-discount-tax` (ADR-0073, addendum of 26 Dec 2026; ADR-0076): what a
-- discount the platform pays does to the amount a seller's sale is taxed on. It is the first rule with a
-- choice: its value is one of the options of the registry in modules/settings/domain/law-rules.ts and
-- nothing else. The list of names is replaced; the checks of the other rules stay.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('invoice-limits', 'platform-discount-tax', 'tax-status-evidence', 'tax-year')) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_platform_discount_tax_check" CHECK (
    "rule" <> 'platform-discount-tax' OR "values" IN (
      '{"taxableAmount": "does-not-reduce"}'::jsonb, '{"taxableAmount": "reduces"}'::jsonb)) NOT VALID;
COMMIT;

-- In a transaction of its own: it lets reads and writes go on.
ALTER TABLE "settings"."law_rule_versions"
  VALIDATE CONSTRAINT "law_rule_versions_rule_check",
  VALIDATE CONSTRAINT "law_rule_versions_platform_discount_tax_check";
