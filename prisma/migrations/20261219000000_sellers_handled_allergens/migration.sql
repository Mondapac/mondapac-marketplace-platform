-- Diet and allergen plan DA1 part 2 (decision P2, 18 Dec 2026): the allergens a seller handles on
-- site, applied as "may contain" to the seller's own fresh products. Three columns on the store
-- profile. The list defaults to empty (a constant default: no table rewrite); the two "changed"
-- columns stay NULL until the first change. No grant change (UPDATE is already granted).

-- AlterTable
-- A short lock wait: the ALTER takes an exclusive lock and must not queue behind a long
-- transaction (and hold every reader of the table behind it); a timeout fails the deploy cleanly.
SET lock_timeout = '5s';

ALTER TABLE "sellers"."store_profiles" ADD COLUMN     "handled_allergens" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "handled_allergens_changed_at" TIMESTAMPTZ(6),
ADD COLUMN     "handled_allergens_changed_by_account_id" UUID;

-- Hand-written: the CHECKs, added NOT VALID here and validated in their own migration
-- (20261219000100). Which codes are allowed is the use case's (the shared allergen list).
ALTER TABLE "sellers"."store_profiles"
  ADD CONSTRAINT "store_profiles_handled_allergens_size_check" CHECK (cardinality("handled_allergens") <= 32) NOT VALID,
  ADD CONSTRAINT "store_profiles_handled_allergens_no_null_check" CHECK (array_position("handled_allergens", NULL) IS NULL) NOT VALID,
  ADD CONSTRAINT "store_profiles_handled_allergens_changed_check" CHECK (("handled_allergens_changed_at" IS NULL) = ("handled_allergens_changed_by_account_id" IS NULL)) NOT VALID,
  ADD CONSTRAINT "store_profiles_handled_allergens_set_changed_check" CHECK (cardinality("handled_allergens") = 0 OR "handled_allergens_changed_at" IS NOT NULL) NOT VALID;
