-- Only the worker writes the audit chain (docs/design/data/platform.md 10.2 and 11.6, ADR-0032): INSERT on
-- the two seal tables moves from the application group to the worker's group. Everyone keeps SELECT.
-- The group comes from the cluster bootstrap, which must have run first (scripts/db/require-roles.sql stops
-- the deployment before this file when it has not). A worker that still signs in as mondapac_api can no
-- longer seal after this: stop the worker before the migration, start the new one after it.
SET lock_timeout = '5s';

REVOKE INSERT ON TABLE "platform"."audit_log_seal", "platform"."audit_chain_checkpoint" FROM "mondapac_app";
GRANT INSERT ON TABLE "platform"."audit_log_seal", "platform"."audit_chain_checkpoint" TO "mondapac_worker";
