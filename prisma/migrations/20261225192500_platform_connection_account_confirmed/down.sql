-- Reverses 20261225192500_platform_connection_account_confirmed. No key is lost, but who confirmed
-- which set is: a `confirmed` step stays in the history as `saved`, which the release before knows, and
-- after another roll forward every key of an AI route waits for its confirmation again (off, not on).
-- The release before does not know these services and reads the server's environment for them:
-- a key that was removed or marked as leaked in the panel counts again if the environment still has it, so
-- take it out there first (docs/security/runbooks/leaked-secret.md).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

DROP TRIGGER "service_connections_guard_confirmed" ON "platform"."service_connections";
DROP FUNCTION "platform"."service_connections_guard_confirmed"();
ALTER TABLE "platform"."service_connections"
  DROP CONSTRAINT "service_connections_confirmed_value_id_fkey",
  DROP CONSTRAINT "service_connections_confirmed_value_id_check",
  DROP CONSTRAINT "service_connections_last_action_check";
ALTER TABLE "platform"."service_connection_history" DROP CONSTRAINT "service_connection_history_action_check";

-- A connection moves one version at a time and the history never changes (triggers), so both rest here.
ALTER TABLE "platform"."service_connections" DISABLE TRIGGER "service_connections_guard_update";
UPDATE "platform"."service_connections" SET "last_action" = 'saved' WHERE "last_action" = 'confirmed';
-- The check of the set in force waits for the end of the unit; run it now, before the table changes.
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE "platform"."service_connections" ENABLE TRIGGER "service_connections_guard_update";
ALTER TABLE "platform"."service_connection_history" DISABLE TRIGGER "service_connection_history_no_change";
UPDATE "platform"."service_connection_history" SET "action" = 'saved' WHERE "action" = 'confirmed';
ALTER TABLE "platform"."service_connection_history" ENABLE TRIGGER "service_connection_history_no_change";

REVOKE UPDATE ("confirmed_value_id") ON TABLE "platform"."service_connections" FROM "mondapac_app";
ALTER TABLE "platform"."service_connections" DROP COLUMN "confirmed_value_id";
ALTER TABLE "platform"."service_connections"
  ADD CONSTRAINT "service_connections_last_action_check" CHECK (
    "last_action" IN ('saved', 'replaced', 'restored', 'removed', 'leaked'));
ALTER TABLE "platform"."service_connection_history"
  ADD CONSTRAINT "service_connection_history_action_check" CHECK (
    "action" IN ('saved', 'replaced', 'restored', 'removed', 'leaked'));

COMMIT;
