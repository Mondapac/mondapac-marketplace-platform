-- Marketing plan PR 2.3: gift with purchase, "spend A$50 at this store, get one pack of dates free".
-- One new column, null on every stored row, so nothing is rewritten; the new CHECKs hold the old ones,
-- so every stored row passes. The table is small and is scanned once under the lock.
SET lock_timeout = '5s';

ALTER TABLE "promotions"."promotions" ADD COLUMN "gift_product_id" UUID;

ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_type_check",
  DROP CONSTRAINT "promotions_params_check";

-- As 20261031140000 and 20261031090000, plus GIFT_WITH_PURCHASE. A gift has its product, the units of
-- one order, the spend that earns it and, as its FIXED reward, the highest price of a unit. It is given
-- whole or not at all, so it has no limit per order. The funding rule already fits: a gift is the
-- seller's or the platform's, never co-funded.
ALTER TABLE "promotions"."promotions"
  ADD CONSTRAINT "promotions_type_check" CHECK ("type" IN ('SELLER_SALE', 'CART_DISCOUNT', 'CART_CODE', 'FREE_SHIPPING', 'CO_FUNDED_CAMPAIGN', 'TIERED_CART', 'BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE', 'FLASH_SALE', 'BATCH_CODE', 'CUSTOMER_GROUP', 'STORE_FOLLOWER', 'REFERRAL', 'CASHBACK', 'GIFT_WITH_PURCHASE')),
  ADD CONSTRAINT "promotions_params_check" CHECK (
    CASE "type"
      WHEN 'BUY_X_GET_Y' THEN
        COALESCE("buy_qty" BETWEEN 1 AND 1000, false) AND COALESCE("get_qty" BETWEEN 1 AND 1000, false)
        AND "group_qty" IS NULL
      WHEN 'MULTI_BUY' THEN
        COALESCE("group_qty" BETWEEN 2 AND 1000, false) AND "buy_qty" IS NULL AND "get_qty" IS NULL
        AND "reward_kind" = 'FIXED'
      WHEN 'BUNDLE' THEN
        "buy_qty" IS NULL AND "get_qty" IS NULL AND "group_qty" IS NULL AND "reward_kind" = 'FIXED'
      WHEN 'GIFT_WITH_PURCHASE' THEN
        COALESCE("get_qty" BETWEEN 1 AND 10, false) AND "buy_qty" IS NULL AND "group_qty" IS NULL
        AND "reward_kind" = 'FIXED' AND COALESCE("min_spend_minor" >= 1, false)
        AND "max_per_order_minor" IS NULL AND "cap_minor" IS NULL
      ELSE "buy_qty" IS NULL AND "get_qty" IS NULL AND "group_qty" IS NULL
    END
    AND ("type" = 'GIFT_WITH_PURCHASE') = ("gift_product_id" IS NOT NULL)
    AND ("max_repeats_per_order" IS NULL
      OR ("type" IN ('BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE') AND "max_repeats_per_order" BETWEEN 1 AND 1000)));

GRANT UPDATE ("gift_product_id") ON TABLE "promotions"."promotions" TO "mondapac_app";
