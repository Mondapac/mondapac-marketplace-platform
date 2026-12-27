-- Reverses 20261225188700_loyalty_shop_points.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
-- Before the check, so that nothing is set or given between the check and the change.
LOCK TABLE "loyalty"."accounts", "loyalty"."order_points", "loyalty"."shop_prices",
  "loyalty"."shop_terms", "loyalty"."shop_points", "loyalty"."shop_charges", "loyalty"."point_entries"
  IN ACCESS EXCLUSIVE MODE;

-- Refuses once a price or a shop's terms were saved (points and charges need terms): they would be lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "loyalty"."shop_prices") OR EXISTS (SELECT 1 FROM "loyalty"."shop_terms") THEN
    RAISE EXCEPTION 'loyalty holds prices or terms of the points of shops: cannot go down';
  END IF;
END $$;

DROP TRIGGER "point_entries_shop_points" ON "loyalty"."point_entries";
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

REVOKE ALL ON TABLE "loyalty"."shop_charges", "loyalty"."shop_points", "loyalty"."shop_terms",
  "loyalty"."shop_prices" FROM "mondapac_app";
DROP TABLE "loyalty"."shop_charges";
DROP TABLE "loyalty"."shop_points";
DROP TABLE "loyalty"."shop_terms";
DROP TABLE "loyalty"."shop_prices";
DROP FUNCTION "loyalty"."check_shop_points"();
DROP FUNCTION "loyalty"."guard_shop_charge_update"();
DROP FUNCTION "loyalty"."guard_shop_points_update"();
COMMIT;
