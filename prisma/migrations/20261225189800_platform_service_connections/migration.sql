-- Connections: the keys of outside services, encrypted (ADR-0080; Settings > Connections, PR 1).
-- 1. `service_connection_values`: one row per set of values an admin entered (a draft first, then in
--    force, then kept for the restore window). The secrets are sealed under a data key of their own,
--    which is stored wrapped by a key outside this database. Erasing takes the sealed values and the
--    wrapped key out; the row stays, to say who entered it and when.
-- 2. `service_connections`: one row per service with what is in force. No row: the panel never held
--    this service and the server's own value counts. A row with no current value: switched off.
-- 3. `service_connection_history`: one insert-only row per change, without any value.
-- New, empty tables: no backfill and no lock on an existing one.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

CREATE FUNCTION "platform"."service_connections_reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'platform.%: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

-- 1. Values.
CREATE TABLE "platform"."service_connection_values" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "service" VARCHAR(40) NOT NULL,
    "seen_version" INTEGER NOT NULL,
    "wrapped_key" TEXT,
    "wrapping_key_id" VARCHAR(256),
    "sealed_fields" JSONB,
    "hints" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "applied_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "erased_at" TIMESTAMPTZ(6),

    CONSTRAINT "service_connection_values_pkey" PRIMARY KEY ("market_id","id")
)
-- An erased or replaced row version still holds the old sealed values until a vacuum: clean up after
-- the first one. The tables are tiny, so this costs nothing.
WITH (
  autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 0,
  toast.autovacuum_vacuum_scale_factor = 0, toast.autovacuum_vacuum_threshold = 0
);

-- What the pointers below refer to, so that a pointer never names another service's set.
CREATE UNIQUE INDEX "service_connection_values_market_id_service_id_key"
  ON "platform"."service_connection_values" ("market_id", "service", "id");

ALTER TABLE "platform"."service_connection_values"
  ADD CONSTRAINT "service_connection_values_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_connection_values_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "service_connection_values_service_check" CHECK ("service" ~ '^[a-z][a-z0-9-]{1,39}$'),
  ADD CONSTRAINT "service_connection_values_seen_version_check" CHECK ("seen_version" >= 0),
  ADD CONSTRAINT "service_connection_values_wrapped_key_check" CHECK (
    "wrapped_key" IS NULL OR char_length("wrapped_key") BETWEEN 1 AND 1024),
  ADD CONSTRAINT "service_connection_values_sealed_fields_check" CHECK (
    "sealed_fields" IS NULL
    OR (jsonb_typeof("sealed_fields") = 'object' AND pg_column_size("sealed_fields") <= 65536)),
  ADD CONSTRAINT "service_connection_values_hints_check" CHECK (
    jsonb_typeof("hints") = 'object' AND pg_column_size("hints") <= 2048),
  -- Erased means that nothing is left to decrypt, and nothing else does.
  ADD CONSTRAINT "service_connection_values_erased_at_check" CHECK (
    ("erased_at" IS NULL) = ("wrapped_key" IS NOT NULL)
    AND ("wrapped_key" IS NULL) = ("wrapping_key_id" IS NULL)
    AND ("wrapped_key" IS NULL) = ("sealed_fields" IS NULL)),
  -- A draft always ends.
  ADD CONSTRAINT "service_connection_values_expires_at_check" CHECK (
    "applied_at" IS NOT NULL OR "expires_at" IS NOT NULL);

-- What the hourly clean-up looks for.
CREATE INDEX "service_connection_values_market_id_expires_at_idx" ON "platform"."service_connection_values"
  ("market_id", "expires_at") WHERE "erased_at" IS NULL AND "expires_at" IS NOT NULL;
CREATE INDEX "service_connection_values_market_id_service_idx" ON "platform"."service_connection_values"
  ("market_id", "service") WHERE "erased_at" IS NULL;

-- 2. Connections.
CREATE TABLE "platform"."service_connections" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "service" VARCHAR(40) NOT NULL,
    "id" UUID NOT NULL,
    "scope" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "last_action" VARCHAR(16) NOT NULL,
    "current_value_id" UUID,
    "previous_value_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "service_connections_pkey" PRIMARY KEY ("market_id","service")
);

-- At most one row in the whole database for a service that every Market shares. It sees only `site`
-- rows; the scope of a service comes from the code and never changes (trigger).
CREATE UNIQUE INDEX "service_connections_service_site_key" ON "platform"."service_connections"
  ("service") WHERE "scope" = 'site';

ALTER TABLE "platform"."service_connections"
  ADD CONSTRAINT "service_connections_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_connections_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "service_connections_service_check" CHECK ("service" ~ '^[a-z][a-z0-9-]{1,39}$'),
  ADD CONSTRAINT "service_connections_scope_check" CHECK ("scope" IN ('site', 'market')),
  ADD CONSTRAINT "service_connections_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "service_connections_last_action_check" CHECK (
    "last_action" IN ('saved', 'replaced', 'restored', 'removed', 'leaked')),
  ADD CONSTRAINT "service_connections_current_value_id_check" CHECK (
    ("current_value_id" IS NULL) = ("last_action" IN ('removed', 'leaked'))),
  ADD CONSTRAINT "service_connections_previous_value_id_check" CHECK (
    "last_action" <> 'leaked' OR "previous_value_id" IS NULL),
  ADD CONSTRAINT "service_connections_pointers_check" CHECK (
    "current_value_id" IS NULL OR "previous_value_id" IS NULL
    OR "current_value_id" <> "previous_value_id"),
  ADD CONSTRAINT "service_connections_current_value_id_fkey" FOREIGN KEY ("market_id", "service", "current_value_id")
    REFERENCES "platform"."service_connection_values" ("market_id", "service", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "service_connections_previous_value_id_fkey" FOREIGN KEY ("market_id", "service", "previous_value_id")
    REFERENCES "platform"."service_connection_values" ("market_id", "service", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Every change is a new version, so each server sees it.
CREATE FUNCTION "platform"."service_connections_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (NEW."market_id", NEW."tenant_id", NEW."service", NEW."id", NEW."scope")
     IS DISTINCT FROM (OLD."market_id", OLD."tenant_id", OLD."service", OLD."id", OLD."scope")
     OR NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'platform.service_connections: only the next version of the same connection'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

-- An entered set never changes: it is applied once, its end may move, and it is erased once. What is
-- in force cannot be erased.
CREATE FUNCTION "platform"."service_connection_values_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (NEW."market_id", NEW."tenant_id", NEW."id", NEW."service", NEW."seen_version", NEW."hints",
      NEW."created_at", NEW."created_by_account_id")
     IS DISTINCT FROM
     (OLD."market_id", OLD."tenant_id", OLD."id", OLD."service", OLD."seen_version", OLD."hints",
      OLD."created_at", OLD."created_by_account_id")
     OR OLD."erased_at" IS NOT NULL
     OR (OLD."applied_at" IS NOT NULL AND NEW."applied_at" IS DISTINCT FROM OLD."applied_at")
     OR (NEW."erased_at" IS NULL AND
         (NEW."wrapped_key", NEW."wrapping_key_id", NEW."sealed_fields")
         IS DISTINCT FROM (OLD."wrapped_key", OLD."wrapping_key_id", OLD."sealed_fields")) THEN
    RAISE EXCEPTION 'platform.service_connection_values: an entered set never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."erased_at" IS NOT NULL AND EXISTS (
    SELECT FROM "platform"."service_connections" AS connection
    WHERE connection."market_id" = OLD."market_id" AND connection."current_value_id" = OLD."id"
  ) THEN
    RAISE EXCEPTION 'platform.service_connection_values: what is in force cannot be erased'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

-- What is in force was confirmed, has no end and can be opened. Checked at the end of the unit, because
-- the pointer moves before the set is marked. The row lock makes a clean-up that runs at the same time
-- wait, so it cannot erase the set in between.
CREATE FUNCTION "platform"."service_connections_check_current"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM "platform"."service_connection_values" AS entered
    WHERE entered."market_id" = NEW."market_id" AND entered."service" = NEW."service"
      AND entered."id" = NEW."current_value_id"
      AND entered."applied_at" IS NOT NULL AND entered."expires_at" IS NULL
      AND entered."erased_at" IS NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'platform.service_connections: what is in force must be confirmed, kept and without an end'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;

-- 3. History.
CREATE TABLE "platform"."service_connection_history" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "service" VARCHAR(40) NOT NULL,
    "version" INTEGER NOT NULL,
    "action" VARCHAR(16) NOT NULL,
    "value_id" UUID,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID NOT NULL,

    CONSTRAINT "service_connection_history_pkey" PRIMARY KEY ("market_id","service","version")
);

ALTER TABLE "platform"."service_connection_history"
  ADD CONSTRAINT "service_connection_history_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_connection_history_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "service_connection_history_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "service_connection_history_action_check" CHECK (
    "action" IN ('saved', 'replaced', 'restored', 'removed', 'leaked')),
  ADD CONSTRAINT "service_connection_history_value_id_check" CHECK (
    ("value_id" IS NULL) = ("action" IN ('removed', 'leaked'))),
  ADD CONSTRAINT "service_connection_history_connection_fkey" FOREIGN KEY ("market_id", "service")
    REFERENCES "platform"."service_connections" ("market_id", "service")
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "service_connection_history_value_id_fkey" FOREIGN KEY ("market_id", "service", "value_id")
    REFERENCES "platform"."service_connection_values" ("market_id", "service", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Triggers.
CREATE TRIGGER "service_connections_guard_update" BEFORE UPDATE ON "platform"."service_connections"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_connections_guard_update"();
CREATE CONSTRAINT TRIGGER "service_connections_check_current" AFTER INSERT OR UPDATE
  ON "platform"."service_connections" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW."current_value_id" IS NOT NULL)
  EXECUTE FUNCTION "platform"."service_connections_check_current"();
CREATE TRIGGER "service_connections_no_delete" BEFORE DELETE ON "platform"."service_connections"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_connections_reject_mutation"();
CREATE TRIGGER "service_connections_no_truncate" BEFORE TRUNCATE ON "platform"."service_connections"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_connections_reject_mutation"();
CREATE TRIGGER "service_connection_values_guard_update" BEFORE UPDATE ON "platform"."service_connection_values"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_connection_values_guard_update"();
CREATE TRIGGER "service_connection_values_no_delete" BEFORE DELETE ON "platform"."service_connection_values"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_connections_reject_mutation"();
CREATE TRIGGER "service_connection_values_no_truncate" BEFORE TRUNCATE ON "platform"."service_connection_values"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_connections_reject_mutation"();
CREATE TRIGGER "service_connection_history_no_change" BEFORE UPDATE OR DELETE ON "platform"."service_connection_history"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_connections_reject_mutation"();
CREATE TRIGGER "service_connection_history_no_truncate" BEFORE TRUNCATE ON "platform"."service_connection_history"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_connections_reject_mutation"();

-- Grants: nothing is deleted; only the listed columns change.
GRANT SELECT, INSERT,
  UPDATE ("version", "last_action", "current_value_id", "previous_value_id", "updated_at", "updated_by_account_id")
  ON TABLE "platform"."service_connections" TO "mondapac_app";
GRANT SELECT, INSERT,
  UPDATE ("wrapped_key", "wrapping_key_id", "sealed_fields", "applied_at", "expires_at", "erased_at")
  ON TABLE "platform"."service_connection_values" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "platform"."service_connection_history" TO "mondapac_app";

COMMIT;
