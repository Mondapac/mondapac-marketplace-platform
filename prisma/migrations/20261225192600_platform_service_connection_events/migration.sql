-- Connections PR 6 (ADR-0080 decision 6.4): the first event that came signed with each webhook secret of
-- an outside service, so the page can say "Waiting for first event". One row per saved set and field,
-- written once and never changed; none for the server's own values, which change without a trace here. It
-- holds a time, never a secret or anything of the event.
-- A new, empty table: no backfill and no lock on an existing one beyond the foreign key's.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

CREATE TABLE "platform"."service_connection_events" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "service" VARCHAR(40) NOT NULL,
    "field" VARCHAR(40) NOT NULL,
    "value_id" UUID NOT NULL,
    "first_event_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "service_connection_events_pkey" PRIMARY KEY ("market_id","id")
);

ALTER TABLE "platform"."service_connection_events"
  ADD CONSTRAINT "service_connection_events_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_connection_events_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "service_connection_events_service_check" CHECK ("service" ~ '^[a-z][a-z0-9-]{1,39}$'),
  ADD CONSTRAINT "service_connection_events_field_check" CHECK ("field" ~ '^[a-z][a-z0-9-]{0,39}$'),
  ADD CONSTRAINT "service_connection_events_value_id_fkey" FOREIGN KEY ("market_id", "service", "value_id")
    REFERENCES "platform"."service_connection_values" ("market_id", "service", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- One row per set and field; the page reads by set. Several servers may see the first event at once: the
-- first row stays.
CREATE UNIQUE INDEX "service_connection_events_set_key" ON "platform"."service_connection_events"
  ("market_id", "value_id", "field");

CREATE TRIGGER "service_connection_events_no_change" BEFORE UPDATE OR DELETE ON "platform"."service_connection_events"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_connections_reject_mutation"();
CREATE TRIGGER "service_connection_events_no_truncate" BEFORE TRUNCATE ON "platform"."service_connection_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_connections_reject_mutation"();

GRANT SELECT, INSERT ON TABLE "platform"."service_connection_events" TO "mondapac_app";

COMMIT;
