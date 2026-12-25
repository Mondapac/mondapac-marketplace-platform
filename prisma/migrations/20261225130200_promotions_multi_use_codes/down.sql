-- Reverses 20261225130200_promotions_multi_use_codes. The uses that hold go back to the code
-- (used_at, redeemed_order_id); the released ones stay in the redemptions only.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Refuses while a row exists that the old shape cannot hold.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."promotion_batch_codes" WHERE "max_uses" > 1) THEN
    RAISE EXCEPTION 'promotions holds codes for several uses: cannot go down';
  END IF;
  IF EXISTS (SELECT 1 FROM "promotions"."promotions"
             WHERE "type" IN ('CART_CODE', 'BATCH_CODE') AND "segment_kind" IS NOT NULL) THEN
    RAISE EXCEPTION 'promotions holds codes for a customer group: cannot go down';
  END IF;
END $$;

REVOKE UPDATE ("uses") ON TABLE "promotions"."promotion_batch_codes" FROM "mondapac_app";

-- As 20261117100001.
ALTER TABLE "promotions"."promotions" DROP CONSTRAINT "promotions_phase3_check";
ALTER TABLE "promotions"."promotions"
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
      ELSE "segment_kind" IS NULL AND "segment_min_days" IS NULL AND "segment_group_id" IS NULL
        AND "referee_reward_minor" IS NULL
    END);

DROP TRIGGER "promotion_batch_codes_uses" ON "promotions"."promotion_batch_codes";
DROP FUNCTION "promotions"."guard_batch_code_uses"();
ALTER TABLE "promotions"."promotion_batch_codes"
  ADD COLUMN "used_at" TIMESTAMPTZ(6),
  ADD COLUMN "redeemed_order_id" UUID;
UPDATE "promotions"."promotion_batch_codes" c
   SET "used_at" = u."reserved_at", "redeemed_order_id" = u."order_id"
  FROM "promotions"."promotion_code_uses" u
 WHERE u."market_id" = c."market_id" AND u."code_hash" = c."code_hash" AND u."status" <> 'RELEASED';
ALTER TABLE "promotions"."promotion_batch_codes"
  DROP CONSTRAINT "promotion_batch_codes_uses_check",
  DROP CONSTRAINT "promotion_batch_codes_max_uses_per_account_check",
  DROP CONSTRAINT "promotion_batch_codes_max_uses_check",
  DROP COLUMN "uses",
  DROP COLUMN "max_uses_per_account",
  DROP COLUMN "max_uses",
  ADD CONSTRAINT "promotion_batch_codes_used_check" CHECK ("used_at" IS NULL OR "used_at" >= "created_at"),
  ADD CONSTRAINT "promotion_batch_codes_redeemed_check" CHECK (("used_at" IS NULL) = ("redeemed_order_id" IS NULL));

DROP TABLE "promotions"."promotion_code_uses";
DROP FUNCTION "promotions"."guard_code_use"();

CREATE UNIQUE INDEX "redemptions_code_live_idx" ON "promotions"."redemptions" ("market_id", "code_hash")
  WHERE "code_hash" IS NOT NULL AND "status" <> 'RELEASED';

CREATE FUNCTION "promotions"."guard_batch_code_redemption"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."market_id" = OLD."market_id"
     AND NEW."tenant_id" = OLD."tenant_id"
     AND NEW."code_hash" = OLD."code_hash"
     AND NEW."promotion_id" = OLD."promotion_id"
     AND NEW."batch_id" = OLD."batch_id"
     AND NEW."created_at" = OLD."created_at"
     AND ((OLD."used_at" IS NULL AND NEW."used_at" IS NOT NULL)
          OR (OLD."used_at" IS NOT NULL AND NEW."used_at" IS NULL)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.promotion_batch_codes: change not allowed'
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "promotion_batch_codes_redemption" BEFORE UPDATE ON "promotions"."promotion_batch_codes"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."guard_batch_code_redemption"();
GRANT UPDATE ("used_at", "redeemed_order_id") ON TABLE "promotions"."promotion_batch_codes" TO "mondapac_app";
