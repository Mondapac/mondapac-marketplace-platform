-- Reverses 20261225197700_payout_funding_above_limit. Roll the code back first. Nothing is lost: each
-- run writes these columns again.
SET lock_timeout = '5s';
ALTER TABLE "commission_payouts"."payout_funding_checks"
  DROP CONSTRAINT "payout_funding_checks_above_limit_check",
  DROP CONSTRAINT "payout_funding_checks_missing_check",
  DROP COLUMN "above_limit_count",
  DROP COLUMN "above_limit_minor",
  DROP COLUMN "above_limit_payout_id",
  DROP COLUMN "missing_minor";
