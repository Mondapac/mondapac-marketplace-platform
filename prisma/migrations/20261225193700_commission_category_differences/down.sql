-- Reverses 20261225193700_commission_category_differences. Refused once an admin decided a difference or an
-- order carries one: the release before would charge the general rate again and lose why a rate was what it was.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."category_difference_versions", "commission_payouts"."category_difference_starts",
  "ordering"."order_lines", "commission_payouts"."ledger_entries" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."category_difference_versions")
    OR EXISTS (SELECT 1 FROM "ordering"."order_lines" WHERE "commission_category_difference_bps" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM "commission_payouts"."ledger_entries" WHERE "category_difference_bps" IS NOT NULL) THEN
    RAISE EXCEPTION 'a commission difference of a category was decided: cannot go down';
  END IF;
END $$;

ALTER TABLE "commission_payouts"."ledger_entries" DROP CONSTRAINT "ledger_entries_category_difference_check";
ALTER TABLE "commission_payouts"."ledger_entries" DROP COLUMN "category_difference_bps";
ALTER TABLE "ordering"."order_lines" DROP CONSTRAINT "order_lines_commission_category_difference_check";
ALTER TABLE "ordering"."order_lines" DROP COLUMN "commission_category_difference_bps";

REVOKE ALL ON TABLE "commission_payouts"."category_difference_starts" FROM "mondapac_app";
REVOKE ALL ON TABLE "commission_payouts"."category_difference_versions" FROM "mondapac_app";
DROP TABLE "commission_payouts"."category_difference_starts";
DROP TABLE "commission_payouts"."category_difference_versions";
DROP FUNCTION "commission_payouts"."guard_category_difference_version"();
DROP FUNCTION "commission_payouts"."check_first_category_difference_version"();
COMMIT;
