-- Marketing plan PR 2.4: a seller's discount for a first order from its shop (SELLER_NEW) or for a
-- customer who has not ordered from it for some days (SELLER_RETURNING), and the use-by or best-before
-- date of a near-expiry sale. Two new columns, null on every stored row, so nothing is rewritten; the
-- new CHECKs hold the old ones, so every stored row passes. The table is small and is scanned once.
SET lock_timeout = '5s';

ALTER TABLE "promotions"."promotions"
  ADD COLUMN "pack_date_kind" TEXT,
  ADD COLUMN "pack_date" DATE,
  -- Both or neither, on a seller's flash sale only. The sale is over by the end of that day in its own
  -- zone (the use case); here by the end of it anywhere on earth, UTC-12.
  ADD CONSTRAINT "promotions_pack_date_check" CHECK (
    CASE
      WHEN "pack_date" IS NULL THEN "pack_date_kind" IS NULL
      ELSE
        COALESCE("pack_date_kind" IN ('USE_BY', 'BEST_BEFORE'), false)
        AND "type" = 'FLASH_SALE' AND "funding" = 'SELLER'
        AND COALESCE("ends_at" <= ("pack_date" + 1 + TIME '12:00') AT TIME ZONE 'UTC', false)
    END
  );

ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_type_funding_check",
  DROP CONSTRAINT "promotions_phase3_check";

-- As 20261117100001 and 20261225130200, plus the two segments: paid by the seller, a number of days
-- for a returning customer, one use per customer for a new one.
ALTER TABLE "promotions"."promotions"
  ADD CONSTRAINT "promotions_type_funding_check" CHECK (
    ("type" = 'CO_FUNDED_CAMPAIGN') = ("funding" = 'CO_FUNDED')
    AND ("type" NOT IN ('SELLER_SALE', 'BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE', 'STORE_FOLLOWER') OR "funding" = 'SELLER')
    AND ("type" NOT IN ('FREE_SHIPPING', 'TIERED_CART', 'BATCH_CODE', 'REFERRAL') OR "funding" = 'PLATFORM')
    AND ("type" NOT IN ('CUSTOMER_GROUP', 'CASHBACK')
      OR "funding" = CASE WHEN "segment_kind" IN ('SELLER_EXCLUSIVE', 'SELLER_NEW', 'SELLER_RETURNING') THEN 'SELLER' ELSE 'PLATFORM' END)),
  ADD CONSTRAINT "promotions_phase3_check" CHECK (
    CASE "type"
      WHEN 'CUSTOMER_GROUP' THEN
        COALESCE("segment_kind" IN ('RETURNING_CUSTOMER', 'DELIVERY_ZONE', 'MANUAL_GROUP', 'SELLER_EXCLUSIVE', 'SELLER_NEW', 'SELLER_RETURNING'), false)
        AND CASE "segment_kind"
          WHEN 'RETURNING_CUSTOMER' THEN COALESCE("segment_min_days" BETWEEN 1 AND 3650, false)
          WHEN 'SELLER_RETURNING' THEN COALESCE("segment_min_days" BETWEEN 1 AND 3650, false)
          WHEN 'SELLER_NEW' THEN "segment_min_days" IS NULL AND COALESCE("max_uses_per_customer" = 1, false)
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

-- No UPDATE grant on the two columns: the date buyers were told never changes.
