-- Reverses 20261225193600_loyalty_limit_versions. The changes are lost and the values of the Market
-- files apply again, so it is refused once a change has started.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
-- In the order of the application: the lock row first, then the changes.
LOCK TABLE "loyalty"."limit_locks", "loyalty"."limit_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "loyalty"."limit_versions" WHERE "cancelled_at" IS NULL AND "starts_at" <= clock_timestamp() + interval '1 minute') THEN
    RAISE EXCEPTION 'limit_versions: a change of a limit has started; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "loyalty"."limit_versions";
DROP TABLE "loyalty"."limit_locks";
DROP FUNCTION "loyalty"."guard_limit_version"();
DROP FUNCTION "loyalty"."reject_limit_truncate"();

COMMIT;
