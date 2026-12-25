-- Reverses 20261225166050_ordering_credit_amounts_validate. A validated CHECK cannot be turned back
-- to NOT VALID, and nothing needs to be: the down of 20261225166000 drops them.
SET lock_timeout = '5s';
