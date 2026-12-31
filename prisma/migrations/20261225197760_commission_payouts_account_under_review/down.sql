-- Reverses 20261225197760_commission_payouts_account_under_review: such a payout reads as a pause again.
SET lock_timeout = '5s';

BEGIN;
LOCK TABLE "commission_payouts"."payout_schedule_cursors" IN ACCESS EXCLUSIVE MODE;

UPDATE "commission_payouts"."payout_schedule_cursors"
  SET "block_reason" = 'payouts-paused' WHERE "block_reason" = 'account-under-review';

ALTER TABLE "commission_payouts"."payout_schedule_cursors"
  DROP CONSTRAINT "payout_schedule_cursors_block_reason_check",
  ADD CONSTRAINT "payout_schedule_cursors_block_reason_check" CHECK (
    "block_reason" IS NULL OR "block_reason" IN
      ('below-minimum', 'awaiting-approval', 'account-not-ready', 'cooling-off', 'payouts-paused',
       'zone-missing', 'second-factor-required', 'business-id-recheck'));

COMMIT;
