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
  DROP CONSTRAINT "law_rule_versions_platform_discount_tax_check",
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('invoice-limits', 'tax-status-evidence', 'tax-year'));
COMMIT;
