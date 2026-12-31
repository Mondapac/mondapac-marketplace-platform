-- Reverses 20261225197720_payments_account_fees. Roll the code back first. Every row is a copy of
-- what Stripe states, so the next release reads all of them again.
SET lock_timeout = '5s';

DROP TABLE "payments"."account_fees";
DROP TABLE "payments"."account_fee_reads";
