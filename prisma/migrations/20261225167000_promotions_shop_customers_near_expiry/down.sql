-- Reverses 20261225167000_promotions_shop_customers_near_expiry. It refuses while a promotion that needs
-- it is stored: the older code does not know the segments, and would sell units of a near-expiry sale
-- without their date. Promotions are never deleted by the application, so a rollback of the code alone
-- pauses them and leaves this migration in place.
SET lock_timeout = '5s';

-- Before the look, so that nothing is stored between the look and the change.
LOCK TABLE "promotions"."promotions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "promotions"."promotions"
    WHERE "segment_kind" IN ('SELLER_NEW', 'SELLER_RETURNING') OR "pack_date" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'promotions.promotions: discounts for a shop''s customers or near-expiry sales exist';
  END IF;
END $$;

ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_type_funding_check",
  DROP CONSTRAINT "promotions_phase3_check",
  DROP CONSTRAINT "promotions_pack_date_check",
  DROP COLUMN "pack_date",
  DROP COLUMN "pack_date_kind";

ALTER TABLE "promotions"."promotions"
  ADD CONSTRAINT "promotions_type_funding_check" CHECK (
    ("type" = 'CO_FUNDED_CAMPAIGN') = ("funding" = 'CO_FUNDED')
    AND ("type" NOT IN ('SELLER_SALE', 'BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE', 'STORE_FOLLOWER') OR "funding" = 'SELLER')
    AND ("type" NOT IN ('FREE_SHIPPING', 'TIERED_CART', 'BATCH_CODE', 'REFERRAL') OR "funding" = 'PLATFORM')
    AND ("type" NOT IN ('CUSTOMER_GROUP', 'CASHBACK')
      OR "funding" = CASE WHEN "segment_kind" = 'SELLER_EXCLUSIVE' THEN 'SELLER' ELSE 'PLATFORM' END)),
  ADD CONSTRAINT "promotions_phase3_check" CHECK (
    CASE "type"
      WHEN 'CUSTOMER_GROUP' THEN
        COALESCE("segment_kind" IN ('RETURNING_CUSTOMER', 'DELIVERY_ZONE', 'MANUAL_GROUP', 'SELLER_EXCLUSIVE'), false)
        AND CASE "segment_kind"
          WHEN 'RETURNING_CUSTOMER' THEN COALESCE("segment_min_days" BETWEEN 1 AND 3650, false)
          ELSE "segment_min_days" IS NULL
        END
        AND ("segment_kind" = 'MANUAL_GROUP') = ("segment_group_id" IS NOT NULL)
        AND "referee_reward_minor" IS NULL
      WHEN 'REFERRAL' THEN
        COALESCE("referee_reward_minor" >= 1, false) AND "segment_kind" IS NULL AND "segment_min_days" IS NULL
        AND "segment_group_id" IS NULL
        AND "reward_kind" = 'FIXED' AND "cap_minor" IS NULL AND "max_uses_per_customer" IS NOT NULL
      WHEN 'CASHBACK' THEN
        "reward_kind" = 'PERCENT' AND "cap_minor" IS NOT NULL
        AND ("segment_kind" IS NULL OR "segment_kind" = 'SELLER_EXCLUSIVE')
        AND "segment_min_days" IS NULL AND "segment_group_id" IS NULL
        AND "referee_reward_minor" IS NULL
      WHEN 'CART_CODE' THEN
        ("segment_kind" IS NULL) = ("segment_group_id" IS NULL)
        AND ("segment_kind" IS NULL OR ("segment_kind" = 'MANUAL_GROUP' AND "funding" = 'PLATFORM'))
        AND "segment_min_days" IS NULL AND "referee_reward_minor" IS NULL
      WHEN 'BATCH_CODE' THEN
        ("segment_kind" IS NULL) = ("segment_group_id" IS NULL)
        AND ("segment_kind" IS NULL OR ("segment_kind" = 'MANUAL_GROUP' AND "funding" = 'PLATFORM'))
        AND "segment_min_days" IS NULL AND "referee_reward_minor" IS NULL
      ELSE "segment_kind" IS NULL AND "segment_min_days" IS NULL AND "segment_group_id" IS NULL
        AND "referee_reward_minor" IS NULL
    END);
