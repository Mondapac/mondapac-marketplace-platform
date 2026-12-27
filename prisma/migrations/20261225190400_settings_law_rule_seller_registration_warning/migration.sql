-- The law and tax rule `seller-registration-warning` (ADR-0073 decision 6; ADR-0076; tax section PR 4.2):
-- from which sales a seller who is not registered is told, and how the sales are counted. The values and
-- limits are those of the registry in modules/settings/domain/law-rules.ts. The list of names is
-- replaced; the checks of the other rules stay.
-- Checked at once: the table holds a handful of rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'commission-tax', 'diet-reports', 'email-mark', 'invoice-limits',
      'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice', 'seller-applications',
      'seller-registration-warning', 'sign-in-records', 'tax-status-evidence', 'tax-year',
      'unverified-accounts', 'was-price')),
  ADD CONSTRAINT "law_rule_versions_seller_registration_warning_check" CHECK (
    CASE WHEN "rule" <> 'seller-registration-warning' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'thresholdMinor' - 'warnFromPercent' - 'refunds' - 'projectionDays' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'thresholdMinor', 1, 1000000000)
        AND "settings"."law_rule_number_fits"("values" -> 'warnFromPercent', 50, 100)
        AND "settings"."law_rule_number_fits"("values" -> 'projectionDays', 30, 365)
        AND coalesce("values" -> 'refunds' IN ('"not-subtracted"'::jsonb, '"subtracted"'::jsonb), false)
    END);
COMMIT;
