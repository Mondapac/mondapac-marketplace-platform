-- Reverses 20261225192600_platform_service_connection_events. The page says "Waiting for first event"
-- until the next one; no key is lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
REVOKE ALL ON TABLE "platform"."service_connection_events" FROM "mondapac_app";
DROP TABLE "platform"."service_connection_events";
COMMIT;
