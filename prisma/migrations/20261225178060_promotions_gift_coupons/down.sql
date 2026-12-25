-- Reverses 20261225178060_promotions_gift_coupons. It drops an empty table and an empty column only.
-- By hand: psql --single-transaction, as LOCK TABLE needs a transaction.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Before the check, so that no gift is stored between the check and the change.
LOCK TABLE "promotions"."promotion_apology_locks" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "promotions"."promotions" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "promotions"."promotion_coupon_grants", "promotions"."promotion_gift_coupons" IN ACCESS EXCLUSIVE MODE;

-- Refuses while there is a gift: without its row the limits would start from zero again, and without
-- cap_minor a percentage coupon could take off more than it was approved for. Only a gift makes a row
-- of promotion_apology_locks for a customer, so without gifts the old CHECK holds again.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."promotion_gift_coupons")
     OR EXISTS (SELECT 1 FROM "promotions"."promotion_coupon_grants" WHERE "cap_minor" IS NOT NULL) THEN
    RAISE EXCEPTION 'promotions holds gift coupons with limits: cannot go down';
  END IF;
END $$;

DROP TABLE "promotions"."promotion_gift_coupons";
DROP FUNCTION "promotions"."guard_gift_coupon"();
ALTER TABLE "promotions"."promotion_apology_locks"
  DROP CONSTRAINT "promotion_apology_locks_lock_key_check",
  ADD CONSTRAINT "promotion_apology_locks_lock_key_check" CHECK ("lock_key" ~ '^(order:[0-9a-f-]{36}|month:[0-9a-f-]{36}:[0-9]{4}-[0-9]{2})$');
ALTER TABLE "promotions"."promotion_coupon_grants"
  DROP CONSTRAINT "promotion_coupon_grants_cap_check",
  DROP COLUMN "cap_minor";
