-- Reverses 20261225194500_sellers_application_reminders. Refused once a reminder went out: a seller's
-- wish for no more must not be lost, and the outbox keeps the number of each reminder, so a count that
-- starts again would meet its unique key and that seller could never be reminded.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "sellers"."application_reminders" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "sellers"."application_reminders") THEN
    RAISE EXCEPTION 'sellers.application_reminders: reminders went out; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "sellers"."application_reminders";

COMMIT;
