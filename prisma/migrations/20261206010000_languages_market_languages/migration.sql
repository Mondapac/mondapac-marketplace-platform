-- The languages module (ADR-0057, language module build phase 3): the state of each buyer language
-- per Market, its insert-only history and the module's outbox. The Market's default language has
-- no row (it is always Published). A Draft never published may be deleted (its history stays); a
-- language once published is never deleted, only turned off (trigger).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "languages";

-- CreateTable
CREATE TABLE "languages"."market_languages" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "version" INTEGER NOT NULL,
    "first_published_at" TIMESTAMPTZ(6),
    "added_at" TIMESTAMPTZ(6) NOT NULL,
    "added_by_account_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "market_languages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "languages"."market_language_history" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language_id" UUID NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "version" INTEGER NOT NULL,
    "from_state" VARCHAR(16),
    "to_state" VARCHAR(16) NOT NULL,
    "reason" TEXT,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID NOT NULL,

    CONSTRAINT "market_language_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "languages"."outbox" (
    "event_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "aggregate_version" INTEGER NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "causation_id" UUID,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "market_languages_market_id_language_key" ON "languages"."market_languages"("market_id", "language");

-- CreateIndex
CREATE INDEX "market_language_history_market_id_language_changed_at_idx" ON "languages"."market_language_history"("market_id", "language", "changed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "market_language_history_market_id_language_id_version_key" ON "languages"."market_language_history"("market_id", "language_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "languages"."outbox"("market_id", "aggregate_id", "aggregate_version");

-- Hand-written: scope and value checks.
ALTER TABLE "languages"."market_languages"
  ADD CONSTRAINT "market_languages_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "market_languages_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "market_languages_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "market_languages_state_check" CHECK ("state" IN ('draft', 'published', 'turned-off')),
  ADD CONSTRAINT "market_languages_version_check" CHECK ("version" >= 1),
  -- A published or turned-off language was published once.
  ADD CONSTRAINT "market_languages_first_published_check" CHECK ("state" = 'draft' OR "first_published_at" IS NOT NULL),
  ADD CONSTRAINT "market_languages_updated_at_check" CHECK ("updated_at" >= "added_at");

ALTER TABLE "languages"."market_language_history"
  ADD CONSTRAINT "market_language_history_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "market_language_history_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "market_language_history_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "market_language_history_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "market_language_history_from_state_check" CHECK ("from_state" IS NULL OR "from_state" IN ('draft', 'published', 'turned-off')),
  ADD CONSTRAINT "market_language_history_to_state_check" CHECK ("to_state" IN ('draft', 'published', 'turned-off', 'removed')),
  ADD CONSTRAINT "market_language_history_reason_check" CHECK ("reason" IS NULL OR (char_length("reason") BETWEEN 1 AND 500 AND "reason" = btrim("reason"))),
  ADD CONSTRAINT "market_language_history_turn_off_reason_check" CHECK ("to_state" <> 'turned-off' OR "reason" IS NOT NULL);

ALTER TABLE "languages"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^languages\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- The relay reads the unpublished rows of a Market in event order.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx"
  ON "languages"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

-- A first publish is kept for good, a Published or Turned off language never goes back to Draft,
-- and only a Draft never published may be deleted: a language a buyer may have chosen is turned
-- off, never removed (ADR-0057 decision 5).
CREATE FUNCTION "languages"."market_languages_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."state" <> 'draft' OR OLD."first_published_at" IS NOT NULL THEN
      RAISE EXCEPTION 'languages.market_languages: only a Draft never published may be removed'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."state" <> 'draft' AND NEW."state" = 'draft' THEN
    RAISE EXCEPTION 'languages.market_languages: a published language never returns to Draft'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."first_published_at" IS NOT NULL
     AND NEW."first_published_at" IS DISTINCT FROM OLD."first_published_at" THEN
    RAISE EXCEPTION 'languages.market_languages: the first publish is never changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "market_languages_guard" BEFORE UPDATE OR DELETE ON "languages"."market_languages"
  FOR EACH ROW EXECUTE FUNCTION "languages"."market_languages_guard"();

-- The history is insert-only, also for the owner (like settings.market_setting_history).
CREATE FUNCTION "languages"."reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'languages.%: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "market_language_history_no_update" BEFORE UPDATE ON "languages"."market_language_history"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "market_language_history_no_delete" BEFORE DELETE ON "languages"."market_language_history"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "market_language_history_no_truncate" BEFORE TRUNCATE ON "languages"."market_language_history"
  FOR EACH STATEMENT EXECUTE FUNCTION "languages"."reject_mutation"();

-- Grants. A language row is added, changed (state, version, first publish, who and when) and, for a
-- Draft never published, deleted; its history and the outbox are insert-only (the relay marks
-- `published_at`).
GRANT USAGE ON SCHEMA "languages" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE, UPDATE ("state", "version", "first_published_at", "updated_at", "updated_by_account_id")
  ON TABLE "languages"."market_languages" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "languages"."market_language_history" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "languages"."outbox" TO "mondapac_app";
