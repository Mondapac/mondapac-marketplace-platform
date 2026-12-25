-- Reverses 20261225160000_promotions_hours. It refuses while a promotion with hours is stored:
-- without its hours such a promotion would run all day. Remove the hours, or the promotions, first.
SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."promotions" WHERE "hours_weekdays" IS NOT NULL) THEN
    RAISE EXCEPTION 'promotions.promotions: promotions with hours exist';
  END IF;
END $$;

REVOKE UPDATE ("hours_weekdays", "hours_from_minute", "hours_until_minute", "hours_time_zone") ON TABLE "promotions"."promotions" FROM "mondapac_app";

ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_hours_check",
  DROP COLUMN "hours_time_zone",
  DROP COLUMN "hours_until_minute",
  DROP COLUMN "hours_from_minute",
  DROP COLUMN "hours_weekdays";
