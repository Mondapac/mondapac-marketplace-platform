-- Connections PR 4 (ADR-0080): the keys of the AI routes stay off until an admin confirms that they
-- belong to Mondapac's own account at the provider.
-- `confirmed_value_id` names the last set that was confirmed. It counts only while it is the set in
-- force, so a new set starts unconfirmed and restoring a confirmed one needs nothing more. Services
-- without this rule never use the column.
-- Two tiny tables (a handful of rows per service and year): the checks are validated at once.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

ALTER TABLE "platform"."service_connections" ADD COLUMN "confirmed_value_id" UUID;

ALTER TABLE "platform"."service_connections" DROP CONSTRAINT "service_connections_last_action_check";
ALTER TABLE "platform"."service_connections"
  ADD CONSTRAINT "service_connections_last_action_check" CHECK (
    "last_action" IN ('saved', 'replaced', 'restored', 'removed', 'leaked', 'confirmed')),
  -- A confirmation is of the set in force.
  ADD CONSTRAINT "service_connections_confirmed_value_id_check" CHECK (
    "last_action" <> 'confirmed'
    OR ("confirmed_value_id" IS NOT NULL AND "current_value_id" IS NOT NULL
        AND "confirmed_value_id" = "current_value_id")),
  ADD CONSTRAINT "service_connections_confirmed_value_id_fkey" FOREIGN KEY ("market_id", "service", "confirmed_value_id")
    REFERENCES "platform"."service_connection_values" ("market_id", "service", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "platform"."service_connection_history" DROP CONSTRAINT "service_connection_history_action_check";
ALTER TABLE "platform"."service_connection_history"
  ADD CONSTRAINT "service_connection_history_action_check" CHECK (
    "action" IN ('saved', 'replaced', 'restored', 'removed', 'leaked', 'confirmed'));

-- Only a confirmation confirms, and it moves nothing else: no set is confirmed by being saved, and
-- none is swapped under a confirmation.
CREATE FUNCTION "platform"."service_connections_guard_confirmed"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."confirmed_value_id" IS NOT NULL OR NEW."last_action" = 'confirmed' THEN
      RAISE EXCEPTION 'platform.service_connections: a first set is not confirmed yet'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW."last_action" = 'confirmed' THEN
    IF (NEW."current_value_id", NEW."previous_value_id")
       IS DISTINCT FROM (OLD."current_value_id", OLD."previous_value_id") THEN
      RAISE EXCEPTION 'platform.service_connections: a confirmation changes no set'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW."confirmed_value_id" IS DISTINCT FROM OLD."confirmed_value_id" THEN
    RAISE EXCEPTION 'platform.service_connections: only a confirmation confirms a set'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "service_connections_guard_confirmed" BEFORE INSERT OR UPDATE ON "platform"."service_connections"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_connections_guard_confirmed"();

GRANT UPDATE ("confirmed_value_id") ON TABLE "platform"."service_connections" TO "mondapac_app";

COMMIT;
