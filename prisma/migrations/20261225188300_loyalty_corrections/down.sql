-- Reverses 20261225188300_loyalty_corrections.
SET lock_timeout = '5s';

BEGIN;
-- Before the check, so that nothing is corrected between the check and the change.
LOCK TABLE "loyalty"."accounts", "loyalty"."point_corrections", "loyalty"."correction_months",
  "loyalty"."point_entries", "loyalty"."liability_alerts" IN ACCESS EXCLUSIVE MODE;

-- Refuses once points were corrected: why they moved would be lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "loyalty"."point_corrections") THEN
    RAISE EXCEPTION 'loyalty holds corrections of points: cannot go down';
  END IF;
END $$;

REVOKE ALL ON TABLE "loyalty"."liability_alerts" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."correction_months" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."point_corrections" FROM "mondapac_app";

DROP TRIGGER "point_entries_correction" ON "loyalty"."point_entries";
DROP INDEX "loyalty"."point_entries_market_id_recorded_at_idx";
ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_market_id_correction_id_account_id_fkey",
  DROP CONSTRAINT "point_entries_source_check";
ALTER TABLE "loyalty"."point_entries" DROP COLUMN "correction_id";
ALTER TABLE "loyalty"."point_entries"
  ADD CONSTRAINT "point_entries_source_check" CHECK (
    ("source_kind" = 'SELLER_ORDER' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "seller_order_id" IS NOT NULL AND "source_id" = "seller_order_id"
      AND "order_id" IS NOT NULL AND "program_version" IS NOT NULL AND "rate" IS NOT NULL
      AND ("plan_id" IS NULL) = ("plan_key" IS NULL)
      AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0
      AND "redemption_id" IS NULL AND "award_id" IS NULL)
    OR ("seller_order_id" IS NULL AND "order_id" IS NULL AND "program_version" IS NULL
      AND "plan_id" IS NULL AND "plan_key" IS NULL AND "rate" IS NULL
      AND (("source_kind" = 'REDEMPTION' AND "kind" = 'SPEND'
          AND "redemption_id" IS NOT NULL AND "source_id" = "redemption_id" AND "award_id" IS NULL
          AND (("source_step" = 0 AND "available_delta" < 0)
            OR ("source_step" = 1 AND "available_delta" > 0)))
        OR ("source_kind" = 'ACTIVITY' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
          AND "award_id" IS NOT NULL AND "source_id" = "award_id" AND "redemption_id" IS NULL
          AND "source_step" = (CASE WHEN "kind" = 'REVERSAL'
            THEN - ("pending_delta" + "available_delta") ELSE 0 END))
        OR ("source_kind" = 'ACCOUNT' AND "kind" IN ('EXPIRY', 'CORRECTION')
          AND "source_id" = "account_id" AND "source_step" = "seq"
          AND "redemption_id" IS NULL AND "award_id" IS NULL))));

DROP TABLE "loyalty"."liability_alerts";
DROP TABLE "loyalty"."correction_months";
DROP TABLE "loyalty"."point_corrections";
DROP FUNCTION "loyalty"."check_point_correction"();
DROP FUNCTION "loyalty"."guard_correction_month_update"();
DROP FUNCTION "loyalty"."guard_point_correction_update"();
COMMIT;
