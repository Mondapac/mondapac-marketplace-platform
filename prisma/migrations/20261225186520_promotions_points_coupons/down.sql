-- Reverses 20261225186520_promotions_points_coupons. It refuses while a coupon or the promotion made for
-- points is stored: the older code would give the coupon without its minimum spend, and a free delivery
-- as money off the goods. A rollback of the code alone pauses that promotion and leaves this in place.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Before the look, so that nothing is stored between the look and the change.
LOCK TABLE "promotions"."promotions", "promotions"."promotion_coupon_grants" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."promotions" WHERE "system_purpose" IS NOT NULL)
    OR EXISTS (
      SELECT 1 FROM "promotions"."promotion_coupon_grants"
      WHERE "min_spend_minor" IS NOT NULL OR "free_delivery"
    )
  THEN
    RAISE EXCEPTION 'promotions holds coupons made from points: cannot go down';
  END IF;
END $$;

ALTER TABLE "promotions"."promotion_coupon_grants"
  DROP CONSTRAINT "promotion_coupon_grants_points_check",
  DROP CONSTRAINT "promotion_coupon_grants_free_delivery_check",
  DROP CONSTRAINT "promotion_coupon_grants_min_spend_check",
  DROP COLUMN "free_delivery",
  DROP COLUMN "min_spend_minor";

DROP INDEX "promotions"."promotions_market_id_system_purpose_key";

ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_budget_check",
  DROP CONSTRAINT "promotions_system_purpose_check";

ALTER TABLE "promotions"."promotions"
  ADD CONSTRAINT "promotions_budget_check" CHECK ("funding" = 'SELLER' OR "type" = 'REFERRAL' OR "budget_minor" IS NOT NULL),
  ALTER COLUMN "created_by_account_id" SET NOT NULL,
  DROP COLUMN "system_purpose";
