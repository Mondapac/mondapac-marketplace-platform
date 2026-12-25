-- Reverses 20261225166250_ordering_captured_by_credit_validate. A validated CHECK cannot be turned back
-- to NOT VALID, and nothing needs to be: the down of 20261225166200 drops it.
SET lock_timeout = '5s';
