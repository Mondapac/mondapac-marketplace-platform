-- Reverses 20261225194500_sellers_application_reminders. Refused once a seller asked for no more
-- reminders: that wish must not be lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "sellers"."application_reminders" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "sellers"."application_reminders" WHERE "stopped_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'sellers.application_reminders: sellers stopped the reminders; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "sellers"."application_reminders";

COMMIT;
