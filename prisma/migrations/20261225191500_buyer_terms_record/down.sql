-- Reverses 20261225191500_buyer_terms_record. Refused once a version of the rule was made, an acceptance
-- was recorded or a customer was told: all three are records.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions", "legal"."buyer_terms_acceptances", "notifications"."terms_notices"
  IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "settings"."law_rule_versions" WHERE "rule" = 'buyer-terms-notice'
  ) THEN
    RAISE EXCEPTION 'settings.law_rule_versions: the rule buyer-terms-notice was changed; this migration cannot be reversed';
  END IF;
  IF EXISTS (SELECT 1 FROM "legal"."buyer_terms_acceptances") THEN
    RAISE EXCEPTION 'legal.buyer_terms_acceptances: acceptances were recorded; this migration cannot be reversed';
  END IF;
  IF EXISTS (SELECT 1 FROM "notifications"."terms_notices") THEN
    RAISE EXCEPTION 'notifications.terms_notices: customers were told; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_buyer_terms_notice_check",
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('area-waiting-list', 'behaviour', 'commission-tax', 'diet-reports', 'email-mark',
      'invoice-limits', 'marketing-mail', 'plan-notice', 'platform-discount-tax', 'points-notice',
      'seller-applications', 'seller-registration-warning', 'seller-terms-acceptance',
      'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price'));

DROP TABLE "notifications"."terms_notices";
DROP TABLE "legal"."buyer_terms_acceptances";

COMMIT;
