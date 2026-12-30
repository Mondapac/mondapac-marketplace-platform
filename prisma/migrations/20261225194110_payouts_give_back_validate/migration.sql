-- Validates the checks the previous migration (20261225194100) added NOT VALID, in a transaction of
-- its own: VALIDATE CONSTRAINT takes a SHARE UPDATE EXCLUSIVE lock, so payouts go on meanwhile.
SET lock_timeout = '5s';
SET statement_timeout = '10min';

ALTER TABLE "commission_payouts"."payouts" VALIDATE CONSTRAINT "payouts_amounts_check";
ALTER TABLE "commission_payouts"."payouts" VALIDATE CONSTRAINT "payouts_split_check";
ALTER TABLE "commission_payouts"."payout_postings" VALIDATE CONSTRAINT "payout_postings_accounts_check";
