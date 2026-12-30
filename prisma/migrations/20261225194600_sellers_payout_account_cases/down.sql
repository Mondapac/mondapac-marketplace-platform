-- Reverses 20261225194600_sellers_payout_account_cases. Refused once a version of the rule was made or a
-- case was opened: both are records of what sellers were told.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions", "sellers"."payout_account_cases", "sellers"."buying_gate_states"
  IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "settings"."law_rule_versions" WHERE "rule" = 'seller-payout-account'
  ) THEN
    RAISE EXCEPTION 'settings.law_rule_versions: the rule seller-payout-account was changed; this migration cannot be reversed';
  END IF;
  IF EXISTS (SELECT 1 FROM "sellers"."payout_account_cases") THEN
    RAISE EXCEPTION 'sellers.payout_account_cases: cases were opened; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_seller_payout_account_check",
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('accounting-packages', 'area-waiting-list', 'behaviour', 'buyer-terms-notice',
      'buying-gate', 'commission-returned', 'commission-tax', 'diet-reports', 'email-mark',
      'invoice-limits', 'marketing-mail', 'own-tax-costs', 'plan-notice', 'platform-discount-tax',
      'points-notice', 'seller-applications', 'seller-registration-warning', 'seller-terms-acceptance',
      'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price'));

ALTER TABLE "sellers"."buying_gate_states"
  DROP CONSTRAINT "buying_gate_states_closed_reason_check",
  ADD CONSTRAINT "buying_gate_states_closed_reason_check" CHECK (
    "closed_reason" IN ('no-answer', 'not-settled', 'difference-overdue', 'not-registered',
      'terms-not-accepted'));

DROP TABLE "sellers"."payout_account_cases";

COMMIT;
