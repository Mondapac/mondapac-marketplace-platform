-- Reverses 20261225189200_promotion_limit_versions. The changes are lost and the values of the Market
-- files apply again, so it is refused once a change has started.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
-- In the order of the application: the lock row first, then the changes.
LOCK TABLE "promotions"."limit_locks", "promotions"."limit_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."limit_versions" WHERE "cancelled_at" IS NULL AND "starts_at" <= clock_timestamp() + interval '1 minute') THEN
    RAISE EXCEPTION 'limit_versions: a change of a limit has started; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "promotions"."limit_versions";
DROP TABLE "promotions"."limit_locks";
DROP FUNCTION "promotions"."guard_limit_version"();
DROP FUNCTION "promotions"."reject_limit_truncate"();

COMMIT;
