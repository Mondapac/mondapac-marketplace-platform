-- Marketing plan PR 2.2: a promotion may run only in given hours and on given weekdays. The four
-- columns are null on every stored row ("any time"), so nothing is rewritten; the table is small and
-- is scanned once for the new check.
SET lock_timeout = '5s';

ALTER TABLE "promotions"."promotions"
  ADD COLUMN "hours_weekdays" SMALLINT,
  ADD COLUMN "hours_from_minute" SMALLINT,
  ADD COLUMN "hours_until_minute" SMALLINT,
  ADD COLUMN "hours_time_zone" TEXT,
  -- All four or none; a flash sale counts down to its end, and credit is no discount on a cart.
  -- Every weekday for the whole day is not a limit, so it is not stored as one.
  ADD CONSTRAINT "promotions_hours_check" CHECK (
    CASE
      WHEN "hours_weekdays" IS NULL THEN
        "hours_from_minute" IS NULL AND "hours_until_minute" IS NULL AND "hours_time_zone" IS NULL
      ELSE
        "type" NOT IN ('FLASH_SALE', 'REFERRAL', 'CASHBACK')
        AND "hours_weekdays" BETWEEN 1 AND 127
        AND COALESCE("hours_from_minute" BETWEEN 0 AND 1439, false)
        AND COALESCE("hours_until_minute" BETWEEN 1 AND 1440, false)
        AND "hours_from_minute" <> "hours_until_minute"
        AND NOT ("hours_weekdays" = 127 AND "hours_from_minute" = 0 AND "hours_until_minute" = 1440)
        AND COALESCE(char_length("hours_time_zone") BETWEEN 1 AND 64, false)
    END
  );

GRANT UPDATE ("hours_weekdays", "hours_from_minute", "hours_until_minute", "hours_time_zone") ON TABLE "promotions"."promotions" TO "mondapac_app";
