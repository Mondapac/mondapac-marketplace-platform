-- A payout that payments refused because somebody said a change of the payout account was not theirs is
-- named as such (FE-20261231-payout-report-edge-answers), no longer as a pause.
SET lock_timeout = '5s';

ALTER TABLE "commission_payouts"."payout_schedule_cursors"
  DROP CONSTRAINT "payout_schedule_cursors_block_reason_check",
  ADD CONSTRAINT "payout_schedule_cursors_block_reason_check" CHECK (
    "block_reason" IS NULL OR "block_reason" IN
      ('below-minimum', 'awaiting-approval', 'account-not-ready', 'account-under-review', 'cooling-off',
       'payouts-paused', 'zone-missing', 'second-factor-required', 'business-id-recheck'));
