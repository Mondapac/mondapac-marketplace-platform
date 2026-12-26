-- Points of the points program as a reward of an invite (marketing PR 6.7).
SET lock_timeout = '5s';
-- Programs and points are off, so both tables whose checks are read again are empty or nearly so.
SET statement_timeout = '60s';

-- What each side gets in points, and what they were worth when the version was published.
ALTER TABLE "promotions"."referral_terms"
  ADD COLUMN "referrer_points" INTEGER,
  ADD COLUMN "referrer_points_worth_minor" BIGINT,
  ADD COLUMN "referee_points" INTEGER,
  ADD COLUMN "referee_points_worth_minor" BIGINT;
ALTER TABLE "promotions"."referral_terms"
  DROP CONSTRAINT "referral_terms_referrer_check",
  ADD CONSTRAINT "referral_terms_referrer_check" CHECK (
    ("referrer_credit_minor" IS NOT NULL OR "referrer_coupon_promotion_id" IS NOT NULL
      OR "referrer_points" IS NOT NULL)
    AND ("referrer_credit_minor" IS NULL OR "referrer_credit_minor" >= 1)
    AND ("referrer_coupon_promotion_id" IS NULL) = ("referrer_coupon_amount_minor" IS NULL)
    AND ("referrer_coupon_amount_minor" IS NULL OR "referrer_coupon_amount_minor" >= 1)
    AND ("referrer_coupon_days" IS NULL OR ("referrer_coupon_promotion_id" IS NOT NULL AND "referrer_coupon_days" BETWEEN 1 AND 365))
    AND ("referrer_points" IS NULL) = ("referrer_points_worth_minor" IS NULL)
    AND ("referrer_points" IS NULL OR ("referrer_points" BETWEEN 1 AND 1000000 AND "referrer_points_worth_minor" >= 1))),
  DROP CONSTRAINT "referral_terms_referee_check",
  ADD CONSTRAINT "referral_terms_referee_check" CHECK (
    ("referee_credit_minor" IS NOT NULL OR "referee_coupon_promotion_id" IS NOT NULL
      OR "referee_points" IS NOT NULL)
    AND ("referee_credit_minor" IS NULL OR "referee_credit_minor" >= 1)
    AND ("referee_coupon_promotion_id" IS NULL) = ("referee_coupon_amount_minor" IS NULL)
    AND ("referee_coupon_amount_minor" IS NULL OR "referee_coupon_amount_minor" >= 1)
    AND ("referee_coupon_days" IS NULL OR ("referee_coupon_promotion_id" IS NOT NULL AND "referee_coupon_days" BETWEEN 1 AND 365))
    AND ("referee_points" IS NULL) = ("referee_points_worth_minor" IS NULL)
    AND ("referee_points" IS NULL OR ("referee_points" BETWEEN 1 AND 1000000 AND "referee_points_worth_minor" >= 1)));

-- The points a rewarded referral promised, one row a side. Loyalty gives them from an event.
CREATE TABLE "promotions"."referral_points" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "referral_id" UUID NOT NULL,
    "side" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "points" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "referral_points_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "referral_points_market_id_referral_id_side_key" ON "promotions"."referral_points"("market_id", "referral_id", "side");
CREATE INDEX "referral_points_market_id_account_id_side_idx" ON "promotions"."referral_points"("market_id", "account_id", "side");
ALTER TABLE "promotions"."referral_points"
  ADD CONSTRAINT "referral_points_market_id_referral_id_fkey" FOREIGN KEY ("market_id", "referral_id")
    REFERENCES "promotions"."referrals"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "referral_points_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "referral_points_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "referral_points_side_check" CHECK ("side" IN ('REFERRER', 'REFEREE')),
  ADD CONSTRAINT "referral_points_points_check" CHECK ("points" BETWEEN 1 AND 1000000);
CREATE TRIGGER "referral_points_no_change" BEFORE UPDATE OR DELETE ON "promotions"."referral_points"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "referral_points_no_truncate" BEFORE TRUNCATE ON "promotions"."referral_points"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();
GRANT SELECT, INSERT ON TABLE "promotions"."referral_points" TO "mondapac_app";

-- Points of an invite are usable at once: a PENDING and a FINAL entry together. The source is the
-- referral; `source_step` 0 is who invited, 1 the friend.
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
        OR ("source_kind" = 'INVITE' AND "kind" IN ('PENDING', 'FINAL') AND "source_step" IN (0, 1)
          AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL)
        OR ("source_kind" = 'ACCOUNT' AND "kind" = 'EXPIRY'
          AND "source_id" = "account_id" AND "source_step" = "seq"
          AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL))));
