-- Marketing phase 1, PR 1.1: a generated code that several orders may use, and codes for the members
-- of one customer group only.
--
-- 1. promotion_code_uses: one row for each order that took a generated code (RESERVED, CONFIRMED or
--    RELEASED, as the order's redemption). It replaces the pair used_at / redeemed_order_id of the
--    code, which could name one order only.
-- 2. promotion_batch_codes: how many orders may use the code (max_uses), how many one account may
--    (max_uses_per_account), and how many hold it now (uses, moved under the row's lock). The
--    defaults are 1, so every code made before means what it meant.
-- 3. A CART_CODE or BATCH_CODE of the platform may name a manual customer group.
--
-- The two old columns are dropped, not kept beside the new table: two places that both say whether a
-- code is used could disagree. The tables are small and no deployed environment holds promotions yet.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "promotions"."promotion_code_uses" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "customer_account_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "reserved_at" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6),
    "released_at" TIMESTAMPTZ(6),

    -- One code per order, so also one use per code and order.
    CONSTRAINT "promotion_code_uses_pkey" PRIMARY KEY ("market_id","order_id")
);

-- AddForeignKey
ALTER TABLE "promotions"."promotion_code_uses" ADD CONSTRAINT "promotion_code_uses_market_id_code_hash_fkey" FOREIGN KEY ("market_id", "code_hash") REFERENCES "promotions"."promotion_batch_codes"("market_id", "code_hash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AlterTable
ALTER TABLE "promotions"."promotion_batch_codes"
  ADD COLUMN "max_uses" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "max_uses_per_account" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "uses" INTEGER NOT NULL DEFAULT 0;

-- Hand-written from here. The old guard goes first: it refuses the backfill of the counter.
DROP TRIGGER "promotion_batch_codes_redemption" ON "promotions"."promotion_batch_codes";
DROP FUNCTION "promotions"."guard_batch_code_redemption"();

-- Every use there ever was is in the redemptions (a code is claimed in the unit that writes them).
INSERT INTO "promotions"."promotion_code_uses"
  ("market_id", "tenant_id", "order_id", "code_hash", "customer_account_id", "status", "reserved_at", "confirmed_at", "released_at")
SELECT "market_id", "tenant_id", "order_id", "code_hash", "customer_account_id", "status", "reserved_at", "confirmed_at", "released_at"
  FROM "promotions"."redemptions" WHERE "code_hash" IS NOT NULL;
UPDATE "promotions"."promotion_batch_codes" SET "uses" = 1 WHERE "used_at" IS NOT NULL;

REVOKE UPDATE ("used_at", "redeemed_order_id") ON TABLE "promotions"."promotion_batch_codes" FROM "mondapac_app";
ALTER TABLE "promotions"."promotion_batch_codes"
  DROP CONSTRAINT "promotion_batch_codes_redeemed_check",
  DROP CONSTRAINT "promotion_batch_codes_used_check",
  DROP COLUMN "redeemed_order_id",
  DROP COLUMN "used_at";

-- Several live redemptions of one code are now right; the counter's CHECK is the backstop instead.
DROP INDEX "promotions"."redemptions_code_live_idx";

ALTER TABLE "promotions"."promotion_batch_codes"
  ADD CONSTRAINT "promotion_batch_codes_max_uses_check" CHECK ("max_uses" BETWEEN 1 AND 1000),
  ADD CONSTRAINT "promotion_batch_codes_max_uses_per_account_check" CHECK ("max_uses_per_account" BETWEEN 1 AND "max_uses"),
  ADD CONSTRAINT "promotion_batch_codes_uses_check" CHECK ("uses" BETWEEN 0 AND "max_uses");

ALTER TABLE "promotions"."promotion_code_uses"
  ADD CONSTRAINT "promotion_code_uses_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "promotion_code_uses_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "promotion_code_uses_status_check" CHECK ("status" IN ('RESERVED', 'CONFIRMED', 'RELEASED')),
  ADD CONSTRAINT "promotion_code_uses_state_check" CHECK (
    ("status" = 'RELEASED') = ("released_at" IS NOT NULL)
    AND ("status" <> 'RESERVED' OR "confirmed_at" IS NULL)
    AND ("status" <> 'CONFIRMED' OR "confirmed_at" IS NOT NULL)
    AND ("confirmed_at" IS NULL OR "confirmed_at" >= "reserved_at")
    AND ("released_at" IS NULL OR "released_at" >= "reserved_at")
    AND ("released_at" IS NULL OR "confirmed_at" IS NULL OR "released_at" >= "confirmed_at"));

-- The uses of one code by one account, over the rows that hold (the limit per account).
CREATE INDEX "promotion_code_uses_account_live_idx" ON "promotions"."promotion_code_uses" ("market_id", "code_hash", "customer_account_id")
  WHERE "status" <> 'RELEASED';

-- A code changes only its counter, one use at a time; an update that changes nothing takes the lock.
CREATE FUNCTION "promotions"."guard_batch_code_uses"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."market_id" = OLD."market_id"
     AND NEW."tenant_id" = OLD."tenant_id"
     AND NEW."code_hash" = OLD."code_hash"
     AND NEW."promotion_id" = OLD."promotion_id"
     AND NEW."batch_id" = OLD."batch_id"
     AND NEW."created_at" = OLD."created_at"
     AND NEW."max_uses" = OLD."max_uses"
     AND NEW."max_uses_per_account" = OLD."max_uses_per_account"
     AND abs(NEW."uses" - OLD."uses") <= 1 THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.promotion_batch_codes: change not allowed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "promotion_batch_codes_uses" BEFORE UPDATE ON "promotions"."promotion_batch_codes"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."guard_batch_code_uses"();

-- A use is never deleted. It is inserted RESERVED and only moves RESERVED -> CONFIRMED,
-- RESERVED -> RELEASED or CONFIRMED -> RELEASED, for every role.
CREATE TRIGGER "promotion_code_uses_no_delete" BEFORE DELETE ON "promotions"."promotion_code_uses"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "promotion_code_uses_no_truncate" BEFORE TRUNCATE ON "promotions"."promotion_code_uses"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE FUNCTION "promotions"."guard_code_use"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'RESERVED' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'promotions.promotion_code_uses: a row is inserted RESERVED'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF ((OLD."status" = 'RESERVED' AND NEW."status" IN ('CONFIRMED', 'RELEASED'))
      OR (OLD."status" = 'CONFIRMED' AND NEW."status" = 'RELEASED'))
     AND NEW."market_id" = OLD."market_id"
     AND NEW."tenant_id" = OLD."tenant_id"
     AND NEW."order_id" = OLD."order_id"
     AND NEW."code_hash" = OLD."code_hash"
     AND NEW."customer_account_id" = OLD."customer_account_id"
     AND NEW."reserved_at" = OLD."reserved_at"
     AND (OLD."confirmed_at" IS NULL OR NEW."confirmed_at" = OLD."confirmed_at")
     AND (OLD."status" <> 'RESERVED' OR NEW."status" <> 'RELEASED' OR NEW."confirmed_at" IS NULL) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.promotion_code_uses: % -> % is not allowed', OLD."status", NEW."status"
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "promotion_code_uses_guard" BEFORE INSERT OR UPDATE ON "promotions"."promotion_code_uses"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."guard_code_use"();

-- As 20261117100001, plus: a code (public or generated) of the platform may be for the members of one
-- manual customer group.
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

-- Grants: a use is inserted and changes state only; a code changes its counter only.
GRANT SELECT, INSERT, UPDATE ("status", "confirmed_at", "released_at") ON TABLE "promotions"."promotion_code_uses" TO "mondapac_app";
GRANT UPDATE ("uses") ON TABLE "promotions"."promotion_batch_codes" TO "mondapac_app";
