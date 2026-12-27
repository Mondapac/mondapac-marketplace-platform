-- Reverses 20261225191400_seller_terms_acceptance. Refused once a version of the rule was made or a
-- seller was asked: both are records of what sellers were told.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions", "sellers"."terms_requests", "sellers"."buying_gate_states"
  IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "settings"."law_rule_versions" WHERE "rule" = 'seller-terms-acceptance'
  ) THEN
    RAISE EXCEPTION 'settings.law_rule_versions: the rule seller-terms-acceptance was changed; this migration cannot be reversed';
  END IF;
  IF EXISTS (SELECT 1 FROM "sellers"."terms_requests") THEN
    RAISE EXCEPTION 'sellers.terms_requests: sellers were asked; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_seller_terms_acceptance_check",
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'commission-tax', 'diet-reports', 'email-mark',
      'invoice-limits', 'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice',
      'seller-applications', 'seller-registration-warning', 'sign-in-records',
      'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price'));

ALTER TABLE "sellers"."buying_gate_states"
  DROP CONSTRAINT "buying_gate_states_closed_reason_check",
  ADD CONSTRAINT "buying_gate_states_closed_reason_check" CHECK (
    "closed_reason" IN ('no-answer', 'not-settled', 'difference-overdue', 'not-registered'));

DROP TABLE "sellers"."terms_requests";

COMMIT;
