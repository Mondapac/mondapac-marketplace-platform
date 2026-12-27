-- Reverses 20261225189800_platform_service_connections. Every key saved in the panel is lost and has to
-- be entered again; the release before reads the server's own values only. A key that was removed or
-- marked as leaked in the panel counts again if the server still has it: take it out of the server's
-- environment first (docs/security/runbooks/leaked-secret.md).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
REVOKE ALL ON TABLE "platform"."service_connection_history" FROM "mondapac_app";
REVOKE ALL ON TABLE "platform"."service_connections" FROM "mondapac_app";
REVOKE ALL ON TABLE "platform"."service_connection_values" FROM "mondapac_app";
DROP TABLE "platform"."service_connection_history";
DROP TABLE "platform"."service_connections";
DROP TABLE "platform"."service_connection_values";
DROP FUNCTION "platform"."service_connection_values_guard_update"();
DROP FUNCTION "platform"."service_connections_guard_update"();
DROP FUNCTION "platform"."service_connections_check_current"();
DROP FUNCTION "platform"."service_connections_reject_mutation"();
COMMIT;
