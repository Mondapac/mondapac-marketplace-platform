-- Reverses 20261225197840_shipping_delivery_parcel_validate. A validated CHECK cannot be turned back
-- to NOT VALID, and nothing needs to be: the down of 20261225197830 drops both with their columns.
SET lock_timeout = '5s';
