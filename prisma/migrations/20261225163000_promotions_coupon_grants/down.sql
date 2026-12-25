-- Reverses 20261225163000_promotions_coupon_grants.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Refuses while a customer has a coupon: dropping the table would take it without a trace.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."promotion_coupon_grants") THEN
    RAISE EXCEPTION 'promotions holds personal coupons: cannot go down';
  END IF;
END $$;

DROP TABLE "promotions"."promotion_coupon_grants";
DROP FUNCTION "promotions"."guard_coupon_grant"();
