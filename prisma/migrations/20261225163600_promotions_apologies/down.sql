-- Reverses 20261225163600_promotions_apologies. It drops empty tables only.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Refuses while there is an apology: without its row the limits would start from zero again, while
-- the coupons that were given stay good.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."promotion_apologies") THEN
    RAISE EXCEPTION 'promotions holds apology coupons: cannot go down';
  END IF;
END $$;

DROP TABLE "promotions"."promotion_apologies";
DROP TABLE "promotions"."promotion_apology_locks";
DROP FUNCTION "promotions"."guard_apology"();
DROP INDEX "promotions"."promotion_coupon_grants_market_id_id_key";
