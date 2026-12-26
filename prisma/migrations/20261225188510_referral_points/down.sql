-- Reverses 20261225188510_referral_points.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
-- Before the check, so that nothing is promised or given between the check and the change.
LOCK TABLE "promotions"."referrals", "promotions"."referral_terms", "promotions"."referral_points",
  "loyalty"."point_entries"
  IN ACCESS EXCLUSIVE MODE;

-- Refuses once points were promised or given: the version before this one cannot read them.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."referral_terms"
              WHERE "referrer_points" IS NOT NULL OR "referee_points" IS NOT NULL) THEN
    RAISE EXCEPTION 'promotions holds a referral program that gives points: cannot go down';
  END IF;
  IF EXISTS (SELECT 1 FROM "promotions"."referral_points")
     OR EXISTS (SELECT 1 FROM "loyalty"."point_entries" WHERE "source_kind" = 'INVITE') THEN
    RAISE EXCEPTION 'points were given for invites: cannot go down';
  END IF;
END $$;

ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_source_check",
  ADD CONSTRAINT "point_entries_source_check" CHECK (
    ("source_kind" = 'SELLER_ORDER' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "seller_order_id" IS NOT NULL AND "source_id" = "seller_order_id"
      AND "order_id" IS NOT NULL AND "program_version" IS NOT NULL AND "rate" IS NOT NULL
      AND ("plan_id" IS NULL) = ("plan_key" IS NULL)
      AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0
      AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL)
    OR ("seller_order_id" IS NULL AND "order_id" IS NULL AND "program_version" IS NULL
      AND "plan_id" IS NULL AND "plan_key" IS NULL AND "rate" IS NULL
      AND (("source_kind" = 'REDEMPTION' AND "kind" = 'SPEND'
          AND "redemption_id" IS NOT NULL AND "source_id" = "redemption_id"
          AND "award_id" IS NULL AND "correction_id" IS NULL
          AND (("source_step" = 0 AND "available_delta" < 0)
            OR ("source_step" = 1 AND "available_delta" > 0)))
        OR ("source_kind" = 'ACTIVITY' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
          AND "award_id" IS NOT NULL AND "source_id" = "award_id"
          AND "redemption_id" IS NULL AND "correction_id" IS NULL
          AND "source_step" = (CASE WHEN "kind" = 'REVERSAL'
            THEN - ("pending_delta" + "available_delta") ELSE 0 END))
        OR ("source_kind" = 'CORRECTION' AND "kind" = 'CORRECTION'
          AND "correction_id" IS NOT NULL AND "source_id" = "correction_id" AND "source_step" = 0
          AND "redemption_id" IS NULL AND "award_id" IS NULL)
        OR ("source_kind" = 'ACCOUNT' AND "kind" = 'EXPIRY'
          AND "source_id" = "account_id" AND "source_step" = "seq"
          AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL))));

REVOKE ALL ON TABLE "promotions"."referral_points" FROM "mondapac_app";
DROP TABLE "promotions"."referral_points";
ALTER TABLE "promotions"."referral_terms"
  DROP CONSTRAINT "referral_terms_referrer_check",
  ADD CONSTRAINT "referral_terms_referrer_check" CHECK (
    ("referrer_credit_minor" IS NOT NULL OR "referrer_coupon_promotion_id" IS NOT NULL)
    AND ("referrer_credit_minor" IS NULL OR "referrer_credit_minor" >= 1)
    AND ("referrer_coupon_promotion_id" IS NULL) = ("referrer_coupon_amount_minor" IS NULL)
    AND ("referrer_coupon_amount_minor" IS NULL OR "referrer_coupon_amount_minor" >= 1)
    AND ("referrer_coupon_days" IS NULL OR ("referrer_coupon_promotion_id" IS NOT NULL AND "referrer_coupon_days" BETWEEN 1 AND 365))),
  DROP CONSTRAINT "referral_terms_referee_check",
  ADD CONSTRAINT "referral_terms_referee_check" CHECK (
    ("referee_credit_minor" IS NOT NULL OR "referee_coupon_promotion_id" IS NOT NULL)
    AND ("referee_credit_minor" IS NULL OR "referee_credit_minor" >= 1)
    AND ("referee_coupon_promotion_id" IS NULL) = ("referee_coupon_amount_minor" IS NULL)
    AND ("referee_coupon_amount_minor" IS NULL OR "referee_coupon_amount_minor" >= 1)
    AND ("referee_coupon_days" IS NULL OR ("referee_coupon_promotion_id" IS NOT NULL AND "referee_coupon_days" BETWEEN 1 AND 365)));
ALTER TABLE "promotions"."referral_terms"
  DROP COLUMN "referrer_points",
  DROP COLUMN "referrer_points_worth_minor",
  DROP COLUMN "referee_points",
  DROP COLUMN "referee_points_worth_minor";
COMMIT;
