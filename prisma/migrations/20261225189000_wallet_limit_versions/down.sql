-- Reverses 20261225189000_wallet_limit_versions. Refused once a change has started: the release before
-- reads the Market file, so a cap an admin lowered would silently rise again. Until then no number is lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "wallet"."limit_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "wallet"."limit_versions"
    WHERE "cancelled_at" IS NULL AND "starts_at" <= clock_timestamp() + interval '1 minute'
  ) THEN
    RAISE EXCEPTION 'wallet.limit_versions: a change has started; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "wallet"."limit_locks";
DROP TABLE "wallet"."limit_versions";
DROP FUNCTION "wallet"."guard_limit_version"();
DROP FUNCTION "wallet"."reject_limit_truncate"();

COMMIT;
