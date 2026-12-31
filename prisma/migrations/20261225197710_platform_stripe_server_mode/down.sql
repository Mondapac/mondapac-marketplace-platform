-- Reverses 20261225197710_platform_stripe_server_mode. Roll the code back first. Refused on a database
-- of live mode: applying the migration again would call its real payments test ones.
SET lock_timeout = '5s';

BEGIN;
LOCK TABLE "platform"."stripe_server_mode" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "platform"."stripe_server_mode" WHERE "mode" = 'live') THEN
    RAISE EXCEPTION 'platform.stripe_server_mode: this database is of live mode; this migration cannot be reversed';
  END IF;
END; $$;
DROP TABLE "platform"."stripe_server_mode";
DROP FUNCTION "platform"."stripe_server_mode_guard"();
COMMIT;
