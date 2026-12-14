-- Reverses 20261213130100_identity_agent_population_validate. A validated CHECK cannot be turned
-- back to NOT VALID, and nothing needs to be: the checks stay as they are and the down of
-- 20261213130000 puts the earlier ones back.
SET lock_timeout = '5s';
