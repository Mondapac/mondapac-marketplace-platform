-- Reverses 20261225187210_catalog_revision_tax_reason_validate. A validated CHECK cannot be turned
-- back to NOT VALID and need not be: the down of 20261225187200 drops the checks with their columns.
SET lock_timeout = '5s';
