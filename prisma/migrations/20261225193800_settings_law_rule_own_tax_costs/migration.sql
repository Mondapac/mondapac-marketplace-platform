-- The law and tax rule `own-tax-costs` (ADR-0076; tax section PR 3.6): whether Mondapac claims back the tax
-- inside its courier invoices and Stripe's fees. The options are those of the registry in
-- modules/settings/domain/law-rules.ts. The list of names is replaced; the checks of the other rules stay.
-- Checked at once: the table holds a handful of rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'buyer-terms-notice', 'buying-gate', 'commission-returned',
      'commission-tax', 'diet-reports', 'email-mark', 'invoice-limits', 'marketing-mail', 'own-tax-costs',
      'plan-notice', 'platform-discount-tax', 'points-notice', 'seller-applications',
      'seller-registration-warning', 'seller-terms-acceptance', 'sign-in-records', 'tax-status-evidence',
      'tax-year', 'unverified-accounts', 'was-price')),
  ADD CONSTRAINT "law_rule_versions_own_tax_costs_check" CHECK (
    CASE WHEN "rule" <> 'own-tax-costs' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'courierInvoices' - 'cardFees' = '{}'::jsonb
        AND coalesce("values" -> 'courierInvoices' IN ('"claimed"'::jsonb, '"not-claimed"'::jsonb), false)
        AND coalesce("values" -> 'cardFees' IN ('"claimed"'::jsonb, '"not-claimed"'::jsonb), false)
    END);
COMMIT;
