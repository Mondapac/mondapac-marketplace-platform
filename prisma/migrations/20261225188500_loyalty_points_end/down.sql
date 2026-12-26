-- Reverses 20261225188500_loyalty_points_end.
SET lock_timeout = '5s';

BEGIN;
-- Before the check, so that nobody gets points between the check and the change.
LOCK TABLE "loyalty"."accounts", "loyalty"."redemptions", "loyalty"."point_entries"
  IN ACCESS EXCLUSIVE MODE;

-- Refuses while buyers have points, or can get some back: when each last bought would be lost, and
-- applied again the months would count from the day the account was made, so points could end earlier
-- than was promised. An end that was undone does not fit the older check either.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "loyalty"."accounts"
              WHERE "closed_at" IS NULL AND ("available" > 0 OR "pending" > 0 OR "ended_points" > 0))
     OR EXISTS (SELECT 1 FROM "loyalty"."redemptions" WHERE "state" = 'HELD')
     OR EXISTS (SELECT 1 FROM "loyalty"."point_entries"
                 WHERE "kind" = 'EXPIRY' AND "available_delta" > 0) THEN
    RAISE EXCEPTION 'loyalty holds points of buyers: cannot go down';
  END IF;
END $$;

REVOKE UPDATE ("attempts", "next_try_at", "sent_at") ON TABLE "notifications"."points_end_reminders" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "notifications"."points_end_reminders" FROM "mondapac_app";
DROP TABLE "notifications"."points_end_reminders";

REVOKE UPDATE ("active_at", "ended_at", "ended_points", "ends_at") ON TABLE "loyalty"."accounts" FROM "mondapac_app";
DROP INDEX "loyalty"."accounts_ending_idx";
ALTER TABLE "loyalty"."accounts" DROP COLUMN "ends_at", DROP COLUMN "ended_points",
  DROP COLUMN "ended_at", DROP COLUMN "active_at";
ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_kind_check",
  ADD CONSTRAINT "point_entries_kind_check" CHECK (
    ("kind" = 'PENDING' AND "pending_delta" > 0 AND "available_delta" = 0)
    OR ("kind" = 'FINAL' AND "pending_delta" < 0 AND "available_delta" = - "pending_delta")
    OR ("kind" = 'REVERSAL' AND "pending_delta" <= 0 AND "available_delta" <= 0
        AND ("pending_delta" = 0) <> ("available_delta" = 0))
    OR ("kind" = 'EXPIRY' AND "pending_delta" <= 0 AND "available_delta" <= 0
        AND "pending_delta" + "available_delta" < 0)
    OR ("kind" IN ('SPEND', 'CORRECTION') AND "pending_delta" = 0 AND "available_delta" <> 0));
COMMIT;
