-- Reverses 20261225189810_platform_service_connection_checks. The page says "Not checked" until the next
-- test; no key is lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
REVOKE ALL ON TABLE "platform"."service_connection_checks" FROM "mondapac_app";
DROP TABLE "platform"."service_connection_checks";
COMMIT;
