-- Reverses 20261225187300_loyalty_activity_points.
SET lock_timeout = '5s';

BEGIN;
-- Before the check, so that nothing is given between the check and the change.
LOCK TABLE "loyalty"."accounts", "loyalty"."program_versions", "loyalty"."order_points",
  "loyalty"."activity_awards", "loyalty"."activity_months", "loyalty"."point_entries"
  IN ACCESS EXCLUSIVE MODE;

-- Refuses once a buyer got such points, or a version promises them: both would be lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "loyalty"."activity_awards")
     OR EXISTS (SELECT 1 FROM "loyalty"."program_versions" WHERE "activities" IS NOT NULL) THEN
    RAISE EXCEPTION 'loyalty holds points of activities or a version with them: cannot go down';
  END IF;
END $$;

REVOKE ALL ON TABLE "loyalty"."activity_months" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."activity_awards" FROM "mondapac_app";

DROP TRIGGER "point_entries_activity_award" ON "loyalty"."point_entries";
ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_market_id_award_id_account_id_fkey",
  DROP CONSTRAINT "point_entries_source_check";
ALTER TABLE "loyalty"."point_entries" DROP COLUMN "award_id";
ALTER TABLE "loyalty"."point_entries"
  ADD CONSTRAINT "point_entries_source_check" CHECK (
    ("source_kind" = 'SELLER_ORDER' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "seller_order_id" IS NOT NULL AND "source_id" = "seller_order_id"
      AND "order_id" IS NOT NULL AND "program_version" IS NOT NULL AND "rate" IS NOT NULL
      AND ("plan_id" IS NULL) = ("plan_key" IS NULL)
      AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0
      AND "redemption_id" IS NULL)
    OR ("seller_order_id" IS NULL AND "order_id" IS NULL AND "program_version" IS NULL
      AND "plan_id" IS NULL AND "plan_key" IS NULL AND "rate" IS NULL
      AND (("source_kind" = 'REDEMPTION' AND "kind" = 'SPEND'
          AND "redemption_id" IS NOT NULL AND "source_id" = "redemption_id"
          AND (("source_step" = 0 AND "available_delta" < 0)
            OR ("source_step" = 1 AND "available_delta" > 0)))
        OR ("source_kind" = 'ACCOUNT' AND "kind" IN ('EXPIRY', 'CORRECTION')
          AND "source_id" = "account_id" AND "source_step" = "seq"
          AND "redemption_id" IS NULL))));

DROP TABLE "loyalty"."activity_months";
DROP TABLE "loyalty"."activity_awards";
DROP FUNCTION "loyalty"."check_activity_award"();
DROP FUNCTION "loyalty"."guard_activity_award_update"();
ALTER TABLE "loyalty"."order_points" DROP CONSTRAINT "order_points_shop_check";
ALTER TABLE "loyalty"."order_points" DROP COLUMN "month", DROP COLUMN "seller_id";
ALTER TABLE "loyalty"."program_versions" DROP CONSTRAINT "program_versions_activities_check";
ALTER TABLE "loyalty"."program_versions" DROP COLUMN "activities";
COMMIT;
