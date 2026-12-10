-- Reverses 20261210050100_catalog_variant_net_quantity_validate. A validated CHECK cannot be turned
-- back to NOT VALID, and nothing needs to be: the check stays as it is and the down of
-- 20261210050000 drops it with its columns.
SET lock_timeout = '5s';
