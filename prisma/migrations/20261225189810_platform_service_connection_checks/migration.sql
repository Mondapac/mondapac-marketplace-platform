-- Connections PR 2 (ADR-0080): the last test of each set of values of an outside service. One row per
-- set, or one for the server's own value (`value_id` null), overwritten by the next test. It holds the
-- outcome, when and who, never a value or an answer of the service.
-- A new, empty table: no backfill and no lock on an existing one beyond the foreign key's.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

CREATE TABLE "platform"."service_connection_checks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "service" VARCHAR(40) NOT NULL,
    "value_id" UUID,
    "outcome" VARCHAR(16) NOT NULL,
    "checked_at" TIMESTAMPTZ(6) NOT NULL,
    "checked_by_account_id" UUID NOT NULL,

    CONSTRAINT "service_connection_checks_pkey" PRIMARY KEY ("market_id","id")
);

ALTER TABLE "platform"."service_connection_checks"
  ADD CONSTRAINT "service_connection_checks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_connection_checks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "service_connection_checks_service_check" CHECK ("service" ~ '^[a-z][a-z0-9-]{1,39}$'),
  ADD CONSTRAINT "service_connection_checks_outcome_check" CHECK (
    "outcome" IN ('working', 'refused', 'no-answer')),
  ADD CONSTRAINT "service_connection_checks_value_id_fkey" FOREIGN KEY ("market_id", "service", "value_id")
    REFERENCES "platform"."service_connection_values" ("market_id", "service", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- One row per set, and one for the server's own value.
CREATE UNIQUE INDEX "service_connection_checks_set_key" ON "platform"."service_connection_checks"
  ("market_id", "service", "value_id") NULLS NOT DISTINCT;

GRANT SELECT, INSERT, UPDATE ("outcome", "checked_at", "checked_by_account_id")
  ON TABLE "platform"."service_connection_checks" TO "mondapac_app";

COMMIT;
