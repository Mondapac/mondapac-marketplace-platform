-- Reverses 20261210010100_catalog_revision_shipping_safety_validate. A validated CHECK cannot be
-- turned back to NOT VALID, and nothing needs to be: the checks stay as they are and the down of
-- 20261210010000 drops them with their columns.
SET lock_timeout = '5s';
