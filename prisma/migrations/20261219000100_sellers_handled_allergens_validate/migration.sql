SET lock_timeout = '5s';
SET statement_timeout = '15min';

-- Validates the CHECKs of 20261219000000_sellers_handled_allergens in a migration of their own
-- (catalog rule: CHECKs go in NOT VALID, then are validated separately). Every existing row has
-- an empty list and NULL "changed" columns, so each holds.
ALTER TABLE "sellers"."store_profiles"
  VALIDATE CONSTRAINT "store_profiles_handled_allergens_size_check",
  VALIDATE CONSTRAINT "store_profiles_handled_allergens_no_null_check",
  VALIDATE CONSTRAINT "store_profiles_handled_allergens_changed_check",
  VALIDATE CONSTRAINT "store_profiles_handled_allergens_set_changed_check";
