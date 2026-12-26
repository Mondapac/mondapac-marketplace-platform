-- Email texts PR 0.2 (ADR-0075): the edited texts of platform emails per Market, their append-only
-- history, and the outbox of notifications (until now it had only an inbox). The default texts stay
-- in code: no row means the default. Additive: the version before this one reads none of these tables.

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "notifications"."mail_texts" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "mail_id" VARCHAR(64) NOT NULL,
    "state_id" VARCHAR(64),
    "version" INTEGER NOT NULL,
    "published_parts" JSONB,
    "published_base_fingerprint" CHAR(64),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "draft_parts" JSONB,
    "draft_base_fingerprint" CHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID NOT NULL,

    CONSTRAINT "mail_texts_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "notifications"."mail_text_revisions" (
    "market_id" VARCHAR(8) NOT NULL,
    "mail_text_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "action" VARCHAR(16) NOT NULL,
    "parts" JSONB,
    "base_fingerprint" CHAR(64),
    "change_kind" VARCHAR(16) NOT NULL,
    "note" VARCHAR(500),
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID NOT NULL,

    CONSTRAINT "mail_text_revisions_pkey" PRIMARY KEY ("market_id","mail_text_id","revision")
);

-- CreateTable
CREATE TABLE "notifications"."outbox" (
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

-- CreateIndex. Hand-written: NULLS NOT DISTINCT, so a mail without states has one row too.
CREATE UNIQUE INDEX "mail_texts_market_id_mail_id_state_id_key" ON "notifications"."mail_texts"("market_id", "mail_id", "state_id") NULLS NOT DISTINCT;

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "notifications"."outbox"("market_id", "aggregate_id", "aggregate_version");

-- AddForeignKey
ALTER TABLE "notifications"."mail_text_revisions" ADD CONSTRAINT "mail_text_revisions_market_id_mail_text_id_fkey" FOREIGN KEY ("market_id", "mail_text_id") REFERENCES "notifications"."mail_texts"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope, shape and value checks. Texts and fingerprint go together; 64 kB is above
-- what the text limits of the registry allow, and bounds a faulty writer.
ALTER TABLE "notifications"."mail_texts"
  ADD CONSTRAINT "mail_texts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "mail_texts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "mail_texts_mail_id_check" CHECK ("mail_id" ~ '^[a-z][a-z0-9.-]*$'),
  ADD CONSTRAINT "mail_texts_state_id_check" CHECK ("state_id" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "mail_texts_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "mail_texts_revision_check" CHECK (
    "revision" >= 0 AND "revision" <= "version" AND ("published_parts" IS NULL OR "revision" >= 1)),
  ADD CONSTRAINT "mail_texts_published_check" CHECK (
    ("published_parts" IS NULL AND "published_base_fingerprint" IS NULL)
    OR ("published_parts" IS NOT NULL AND "published_base_fingerprint" IS NOT NULL
      AND jsonb_typeof("published_parts") = 'object' AND octet_length("published_parts"::text) <= 65536
      AND "published_base_fingerprint" ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT "mail_texts_draft_check" CHECK (
    ("draft_parts" IS NULL AND "draft_base_fingerprint" IS NULL)
    OR ("draft_parts" IS NOT NULL AND "draft_base_fingerprint" IS NOT NULL
      AND jsonb_typeof("draft_parts") = 'object' AND octet_length("draft_parts"::text) <= 65536
      AND "draft_base_fingerprint" ~ '^[0-9a-f]{64}$')),
  ADD CONSTRAINT "mail_texts_changed_at_check" CHECK ("changed_at" >= "created_at");
ALTER TABLE "notifications"."mail_text_revisions"
  ADD CONSTRAINT "mail_text_revisions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "mail_text_revisions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "mail_text_revisions_revision_check" CHECK ("revision" >= 1),
  ADD CONSTRAINT "mail_text_revisions_action_check" CHECK (
    ("action" = 'published' AND "parts" IS NOT NULL)
    OR ("action" IN ('reset', 'all-reset') AND "parts" IS NULL)),
  ADD CONSTRAINT "mail_text_revisions_change_kind_check" CHECK ("change_kind" IN ('meaning-changed', 'small-fix')),
  ADD CONSTRAINT "mail_text_revisions_note_check" CHECK ("note" <> ''),
  ADD CONSTRAINT "mail_text_revisions_parts_check" CHECK (
    ("parts" IS NULL AND "base_fingerprint" IS NULL)
    OR ("parts" IS NOT NULL AND "base_fingerprint" IS NOT NULL
      AND jsonb_typeof("parts") = 'object' AND octet_length("parts"::text) <= 65536
      AND "base_fingerprint" ~ '^[0-9a-f]{64}$'));
ALTER TABLE "notifications"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^notifications\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- Hand-written: the relay reads the unpublished rows of a Market in event order.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx"
  ON "notifications"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

-- Hand-written: the history is append-only for every role, the owner included. A trigger function
-- gets no grant (platform.md 10.2).
CREATE FUNCTION "notifications"."reject_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'notifications.%: append-only, % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
REVOKE ALL ON FUNCTION "notifications"."reject_mutation"() FROM PUBLIC;
CREATE TRIGGER "mail_text_revisions_no_update_delete"
  BEFORE UPDATE OR DELETE ON "notifications"."mail_text_revisions"
  FOR EACH ROW EXECUTE FUNCTION "notifications"."reject_mutation"();
CREATE TRIGGER "mail_text_revisions_no_truncate"
  BEFORE TRUNCATE ON "notifications"."mail_text_revisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "notifications"."reject_mutation"();

-- Grants. A text's row stays for good: its mail and state never change, and its history points at it.
GRANT SELECT, INSERT ON TABLE "notifications"."mail_texts" TO "mondapac_app";
GRANT UPDATE ("version", "published_parts", "published_base_fingerprint", "revision", "draft_parts",
  "draft_base_fingerprint", "changed_at", "changed_by_account_id")
  ON TABLE "notifications"."mail_texts" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "notifications"."mail_text_revisions" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "notifications"."outbox" TO "mondapac_app";
