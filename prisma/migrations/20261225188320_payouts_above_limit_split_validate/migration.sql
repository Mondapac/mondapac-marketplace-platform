-- Validates the checks the previous migration (20261225188310) added NOT VALID, in a transaction of
-- its own: VALIDATE CONSTRAINT takes a SHARE UPDATE EXCLUSIVE lock, so payouts go on meanwhile.
SET lock_timeout = '5s';
SET statement_timeout = '10min';

ALTER TABLE "commission_payouts"."payouts" VALIDATE CONSTRAINT "payouts_state_check";
ALTER TABLE "commission_payouts"."payouts" VALIDATE CONSTRAINT "payouts_approval_reason_check";
ALTER TABLE "commission_payouts"."payouts" VALIDATE CONSTRAINT "payouts_minimum_check";
ALTER TABLE "commission_payouts"."payouts" VALIDATE CONSTRAINT "payouts_approval_check";
ALTER TABLE "commission_payouts"."payouts" VALIDATE CONSTRAINT "payouts_split_check";
ALTER TABLE "commission_payouts"."payouts" VALIDATE CONSTRAINT "payouts_above_limit_reason_check";
