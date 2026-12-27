-- Reverses 20261225189100_delivery_limit_versions. The changes are lost and the values of the Market
-- files apply again, so it is refused once a change has started.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
-- The lock row before the versions, as a change of a limit takes them.
LOCK TABLE "shipping"."limit_locks", "shipping"."limit_versions", "sellers"."limit_locks", "sellers"."limit_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "shipping"."limit_versions" WHERE "cancelled_at" IS NULL AND "starts_at" <= clock_timestamp() + interval '1 minute')
    OR EXISTS (SELECT 1 FROM "sellers"."limit_versions" WHERE "cancelled_at" IS NULL AND "starts_at" <= clock_timestamp() + interval '1 minute') THEN
    RAISE EXCEPTION 'limit_versions: a change of a limit has started; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "sellers"."limit_versions";
DROP TABLE "sellers"."limit_locks";
DROP FUNCTION "sellers"."guard_limit_version"();
DROP FUNCTION "sellers"."reject_limit_truncate"();
DROP TABLE "shipping"."limit_versions";
DROP TABLE "shipping"."limit_locks";
DROP FUNCTION "shipping"."guard_limit_version"();
DROP FUNCTION "shipping"."reject_limit_truncate"();

COMMIT;
