-- The law and tax rule `commission-returned` (ADR-0073, note of 27 Dec 2026 on PR 3.5; ADR-0076): whether
-- commission that a refund gave back gets a document of its own or is taken off the seller's next invoice, and
-- how long it may wait for that one. The same names and limits as the registry in
-- modules/settings/domain/law-rules.ts. Checked at once: the table holds a handful of rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'buyer-terms-notice', 'buying-gate', 'commission-returned',
      'commission-tax', 'diet-reports', 'email-mark', 'invoice-limits', 'marketing-mail', 'plan-notice',
      'platform-discount-tax', 'points-notice', 'seller-applications', 'seller-registration-warning',
      'seller-terms-acceptance', 'sign-in-records', 'tax-status-evidence', 'tax-year',
      'unverified-accounts', 'was-price')),
  ADD CONSTRAINT "law_rule_versions_commission_returned_check" CHECK (
    CASE WHEN "rule" <> 'commission-returned' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'returnedCommission' - 'maxWaitDays' = '{}'::jsonb
        AND COALESCE("values" -> 'returnedCommission' IN ('"own-document"', '"next-invoice"'), false)
        AND "settings"."law_rule_number_fits"("values" -> 'maxWaitDays', 7, 90)
    END);
COMMIT;
