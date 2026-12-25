-- Reverses 20261225163000_promotions_coupon_grants. The codes behind the coupons stay: with no grant
-- they are codes that nobody can enter.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "promotions"."promotion_coupon_grants";
DROP FUNCTION "promotions"."guard_coupon_grant"();
