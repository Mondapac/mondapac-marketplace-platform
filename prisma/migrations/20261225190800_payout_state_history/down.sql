-- Reverses 20261225190800_payout_state_history. What the migration read from `payouts` can be read
-- again; a step recorded since is stored nowhere else, so with one stored this refuses to run.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

LOCK TABLE "commission_payouts"."payouts", "commission_payouts"."payout_state_history" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."payout_state_history" WHERE NOT "backfilled") THEN
    RAISE EXCEPTION 'a step of a payout is recorded: this migration cannot be reversed';
  END IF;
END; $$;

REVOKE SELECT ON TABLE "commission_payouts"."payout_state_history" FROM "mondapac_app";
DROP TRIGGER "payouts_write_history_update" ON "commission_payouts"."payouts";
DROP TRIGGER "payouts_write_history_insert" ON "commission_payouts"."payouts";
DROP FUNCTION "commission_payouts"."payouts_write_history"();
DROP TABLE "commission_payouts"."payout_state_history";
COMMIT;
