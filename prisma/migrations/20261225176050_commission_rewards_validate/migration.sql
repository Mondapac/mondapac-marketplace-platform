-- Validates the CHECK 20261225176000 added to the ledger as NOT VALID: every row without a reward is
-- null and passes. In its own transaction, so writes go on while the rows are read.
SET lock_timeout = '5s';

ALTER TABLE "commission_payouts"."ledger_entries" VALIDATE CONSTRAINT "ledger_entries_reward_check";
