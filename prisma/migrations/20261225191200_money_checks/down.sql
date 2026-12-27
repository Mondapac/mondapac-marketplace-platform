-- Reverses 20261225191200_money_checks. A difference is found again by the next night's checks, but
-- the record that one was found, and what an admin decided about it, is stored nowhere else: with one
-- stored this refuses to run. Without one it also drops the runs, that is, the proof of which days were
-- compared and agreed; the next night then goes a month back again.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE "commission_payouts"."money_check_differences" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."money_check_differences") THEN
    RAISE EXCEPTION 'a difference with Stripe is stored: this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "commission_payouts"."money_check_differences";
DROP FUNCTION "commission_payouts"."money_check_differences_guard_insert"();
DROP FUNCTION "commission_payouts"."money_check_differences_guard_update"();
DROP TABLE "commission_payouts"."money_check_runs";
COMMIT;
