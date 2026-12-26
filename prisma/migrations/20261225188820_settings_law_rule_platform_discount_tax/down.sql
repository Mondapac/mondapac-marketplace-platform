-- Reverses 20261225188820_settings_law_rule_platform_discount_tax. Refused once the rule was changed, a
-- cancelled change included: versions are kept for good, and the check before knows no such rule.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "settings"."law_rule_versions" WHERE "rule" = 'platform-discount-tax') THEN
    RAISE EXCEPTION 'settings.law_rule_versions: platform-discount-tax was changed; this migration cannot be reversed';
  END IF;
END; $$;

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
      ELSE false
    END);
COMMIT;
