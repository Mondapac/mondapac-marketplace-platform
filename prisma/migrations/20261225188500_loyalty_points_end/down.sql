-- Reverses 20261225188500_loyalty_points_end.
SET lock_timeout = '5s';

BEGIN;
-- Before the check, so that nobody gets points between the check and the change.
LOCK TABLE "loyalty"."accounts" IN ACCESS EXCLUSIVE MODE;

-- Refuses while buyers have points: when each last bought would be lost, and applied again the months
-- would count from the day the account was made, so points could end earlier than was promised.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "loyalty"."accounts"
              WHERE "closed_at" IS NULL AND ("available" > 0 OR "pending" > 0)) THEN
    RAISE EXCEPTION 'loyalty holds points of buyers: cannot go down';
  END IF;
END $$;

REVOKE UPDATE ("attempts", "next_try_at", "sent_at") ON TABLE "notifications"."points_end_reminders" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "notifications"."points_end_reminders" FROM "mondapac_app";
DROP TABLE "notifications"."points_end_reminders";

REVOKE UPDATE ("active_at", "ends_at") ON TABLE "loyalty"."accounts" FROM "mondapac_app";
DROP INDEX "loyalty"."accounts_ending_idx";
ALTER TABLE "loyalty"."accounts" DROP COLUMN "ends_at", DROP COLUMN "active_at";
COMMIT;
