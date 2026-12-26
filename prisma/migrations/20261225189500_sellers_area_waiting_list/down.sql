-- Reverses 20261225189500_sellers_area_waiting_list. Refused once the law rule was decided: that is the
-- record of a legal decision. Everybody on the list is forgotten; the keys of their rows stay, unused.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions", "settings"."law_rule_holds" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "settings"."law_rule_versions" WHERE "rule" = 'area-waiting-list')
    OR EXISTS (SELECT 1 FROM "settings"."law_rule_holds" WHERE "rule" = 'area-waiting-list')
  THEN
    RAISE EXCEPTION 'settings: the rule area-waiting-list was decided; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "settings"."law_rule_holds"
  DROP CONSTRAINT "law_rule_holds_rule_check",
  ADD CONSTRAINT "law_rule_holds_rule_check" CHECK ("rule" IN ('tax-status-evidence',
    'seller-applications', 'email-mark', 'sign-in-records', 'unverified-accounts', 'behaviour',
    'diet-reports'));
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_area_waiting_list_check",
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('behaviour', 'diet-reports', 'email-mark', 'invoice-limits', 'seller-applications',
      'sign-in-records', 'tax-status-evidence', 'tax-year', 'unverified-accounts'));

DELETE FROM "sellers"."rate_counters"
  WHERE "kind" IN ('waiting.address', 'waiting.market', 'waiting.origin');
ALTER TABLE "sellers"."rate_counters"
  DROP CONSTRAINT "rate_counters_kind_check",
  ADD CONSTRAINT "rate_counters_kind_check" CHECK ("kind" IN (
    'bulk.admin', 'lookup.account', 'lookup.admin', 'lookup.market', 'lookup.origin',
    'reviewer-notice.market', 'reviewer-notice.seller', 'save.account.day', 'save.account.minute',
    'slug-check.account.day', 'slug-check.account.minute', 'store-image.account.day',
    'store-image.account.minute', 'submit.file', 'withdraw.file'));

DROP TABLE "sellers"."area_waiting_entries";

COMMIT;
