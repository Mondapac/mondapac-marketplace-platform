-- Marketing plan PR 6.3: coupons made from points. A coupon may have a minimum spend of its own, or give
-- one free delivery instead of an amount, and the platform keeps one promotion per Market for them,
-- which nobody made. The new columns are null or false on every stored row, so nothing is rewritten; the
-- new CHECKs hold the old ones, so every stored row passes. Both tables are small and are scanned once.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "promotions"."promotions"
  ADD COLUMN "system_purpose" TEXT,
  ALTER COLUMN "created_by_account_id" DROP NOT NULL,
  DROP CONSTRAINT "promotions_budget_check";

ALTER TABLE "promotions"."promotions"
  -- Made by somebody, or kept by the platform for one purpose: then plain platform money for generated
  -- codes, on or paused, without an end, a test or a group.
  ADD CONSTRAINT "promotions_system_purpose_check" CHECK (
    CASE
      WHEN "system_purpose" IS NULL THEN "created_by_account_id" IS NOT NULL
      ELSE
        "system_purpose" = 'POINTS_REWARD' AND "created_by_account_id" IS NULL
        AND "type" = 'BATCH_CODE' AND "funding" = 'PLATFORM' AND "status" IN ('ACTIVE', 'PAUSED')
        AND "ends_at" IS NULL AND NOT "test_mode" AND "segment_kind" IS NULL
    END
  ),
  -- As 20261225177010. The points behind the coupons are the limit there, not a budget.
  ADD CONSTRAINT "promotions_budget_check" CHECK (
    "funding" = 'SELLER' OR "type" = 'REFERRAL' OR "system_purpose" IS NOT NULL
    OR "budget_minor" IS NOT NULL
  );

CREATE UNIQUE INDEX "promotions_market_id_system_purpose_key"
  ON "promotions"."promotions"("market_id", "system_purpose");

ALTER TABLE "promotions"."promotion_coupon_grants"
  ADD COLUMN "min_spend_minor" BIGINT,
  ADD COLUMN "free_delivery" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "promotion_coupon_grants_min_spend_check" CHECK ("min_spend_minor" >= 1),
  ADD CONSTRAINT "promotion_coupon_grants_free_delivery_check" CHECK (
    NOT "free_delivery" OR ("amount_minor" IS NULL AND "cap_minor" IS NULL)
  ),
  -- What its promotion gives is next to nothing, so a coupon for points says itself what it is worth.
  ADD CONSTRAINT "promotion_coupon_grants_points_check" CHECK (
    "source" <> 'POINTS' OR "free_delivery" OR "amount_minor" IS NOT NULL
  );

-- No new grants: the application role inserts whole rows into both tables and has no UPDATE on the new
-- columns, so what a coupon gives and what a promotion is kept for never change.
