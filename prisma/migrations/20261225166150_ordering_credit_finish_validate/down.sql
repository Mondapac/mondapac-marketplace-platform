-- Reverses 20261225166150_ordering_credit_finish_validate. A validated CHECK cannot be turned back to
-- NOT VALID, and nothing needs to be: the down of 20261225166100 drops them.
SET lock_timeout = '5s';
