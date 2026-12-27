-- Reverses 20261225190700_payout_funding_checks. The row is the result of the last run and no
-- history: the older code does without it. Roll the code back first. What the newer code leaves in
-- the payouts is known to the older one (a payout that waits for money is approved, or not made
-- yet), except a slot that opened again after a refusal: that seller is paid at the next slot.
SET lock_timeout = '5s';
DROP TABLE "commission_payouts"."payout_funding_checks";
