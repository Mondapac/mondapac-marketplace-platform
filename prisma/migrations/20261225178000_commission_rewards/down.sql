-- Reverses 20261225178000_commission_rewards. A shop would lose a reward it was promised, a closed
-- source could give again, and a ledger row would lose why its commission is lower: the down refuses
-- while any such row exists. One transaction, and the tables are locked first, so none arrives between
-- the check and the drop.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."ledger_entries", "commission_payouts"."commission_reward_sources",
  "commission_payouts"."commission_rewards" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."ledger_entries" WHERE "reward_amount" IS NOT NULL) THEN
    RAISE EXCEPTION 'commission_payouts.ledger_entries: rows with a reward exist';
  END IF;
  IF EXISTS (SELECT 1 FROM "commission_payouts"."commission_reward_sources") THEN
    RAISE EXCEPTION 'commission_payouts.commission_reward_sources: rewards were given or refused';
  END IF;
END $$;

DROP TABLE "commission_payouts"."commission_reward_entries";
DROP TABLE "commission_payouts"."commission_reward_holds";
DROP TABLE "commission_payouts"."commission_rewards";
DROP TABLE "commission_payouts"."commission_reward_sources";
DROP FUNCTION "commission_payouts"."commission_rewards_guard_update"();

ALTER TABLE "commission_payouts"."ledger_entries"
  DROP CONSTRAINT "ledger_entries_reward_check",
  DROP COLUMN "reward_amount";
COMMIT;
