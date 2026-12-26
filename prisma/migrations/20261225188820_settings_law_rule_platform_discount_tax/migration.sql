-- The law and tax rule `platform-discount-tax` (ADR-0073, addendum of 26 Dec 2026; ADR-0076): what a
-- discount the platform pays does to the amount a seller's sale is taxed on. It is the first rule with
-- a choice, so its value is one of the options of the registry in modules/settings/domain/law-rules.ts
-- and nothing else. The values check is replaced; the other rules stay as they were.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_values_check",
  ADD CONSTRAINT "law_rule_versions_values_check" CHECK (
    CASE
      WHEN jsonb_typeof("values") <> 'object' THEN false
      WHEN "rule" = 'gst-evidence' THEN "values" - 'retentionDays' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'retentionDays', 1827, 7305)
      WHEN "rule" = 'invoice-limits' THEN "values" - 'requiredMinor' - 'buyerDetailsMinor' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'requiredMinor', 0, 100000000)
        AND "settings"."law_rule_number_fits"("values" -> 'buyerDetailsMinor', 0, 100000000)
        AND ("values" -> 'requiredMinor') <= ("values" -> 'buyerDetailsMinor')
      WHEN "rule" = 'tax-year' THEN "values" - 'startMonth' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'startMonth', 1, 12)
      WHEN "rule" = 'platform-discount-tax' THEN "values" IN (
        '{"taxableAmount": "does-not-reduce"}'::jsonb, '{"taxableAmount": "reduces"}'::jsonb)
      ELSE false
    END) NOT VALID;
COMMIT;

-- In a transaction of its own: it lets reads and writes go on.
ALTER TABLE "settings"."law_rule_versions" VALIDATE CONSTRAINT "law_rule_versions_values_check";
