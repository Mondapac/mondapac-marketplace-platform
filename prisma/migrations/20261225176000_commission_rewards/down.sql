-- Reverses 20261225176000_commission_rewards. A ledger row with a reward would lose why its
-- commission is lower, so the down refuses while one exists.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."ledger_entries" WHERE "reward_amount" IS NOT NULL) THEN
    RAISE EXCEPTION 'commission_payouts.ledger_entries: rows with a reward exist';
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
