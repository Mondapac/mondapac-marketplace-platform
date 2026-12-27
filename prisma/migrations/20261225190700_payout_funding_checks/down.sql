-- Reverses 20261225190700_payout_funding_checks. The row is the result of the last run and no
-- history: the older code does without it. That code also knows everything the newer one leaves in
-- the payouts: one that waits for money is an approved payout, or not made yet.
SET lock_timeout = '5s';
DROP TABLE "commission_payouts"."payout_funding_checks";
