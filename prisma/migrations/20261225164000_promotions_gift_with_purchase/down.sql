-- Reverses 20261225164000_promotions_gift_with_purchase. It refuses while a gift with purchase is
-- stored: the older code does not know the type. Promotions are never deleted by the application, so a
-- rollback of the code alone pauses them and leaves this migration in place.
SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."promotions" WHERE "type" = 'GIFT_WITH_PURCHASE') THEN
    RAISE EXCEPTION 'promotions.promotions: gifts with purchase exist';
  END IF;
END $$;

REVOKE UPDATE ("gift_product_id") ON TABLE "promotions"."promotions" FROM "mondapac_app";

ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_type_check",
  DROP CONSTRAINT "promotions_params_check";

ALTER TABLE "promotions"."promotions" DROP COLUMN "gift_product_id";

ALTER TABLE "promotions"."promotions"
  ADD CONSTRAINT "promotions_type_check" CHECK ("type" IN ('SELLER_SALE', 'CART_DISCOUNT', 'CART_CODE', 'FREE_SHIPPING', 'CO_FUNDED_CAMPAIGN', 'TIERED_CART', 'BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE', 'FLASH_SALE', 'BATCH_CODE', 'CUSTOMER_GROUP', 'STORE_FOLLOWER', 'REFERRAL', 'CASHBACK')),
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
      ELSE "buy_qty" IS NULL AND "get_qty" IS NULL AND "group_qty" IS NULL
    END
    AND ("max_repeats_per_order" IS NULL
      OR ("type" IN ('BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE') AND "max_repeats_per_order" BETWEEN 1 AND 1000)));
