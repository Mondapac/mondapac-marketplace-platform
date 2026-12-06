-- The translation store (ADR-0057 decisions 8 and 9, language module build phase 5): the key
-- catalogue synced from the build-time manifest, the release it came from, the translations per
-- Market and language, their insert-only revisions and the catalogue version a buyer site reads.
-- No translation is ever deleted (a key that leaves the code becomes obsolete). A translation's
-- approver is never its author (CHECK), and text with a bidi control is refused (CHECK).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "languages"."translation_keys" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "key" VARCHAR(200) NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "english" TEXT NOT NULL,
    "fingerprint" VARCHAR(12) NOT NULL,
    "state" VARCHAR(8) NOT NULL,
    "first_release" BIGINT NOT NULL,
    "last_release" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "translation_keys_pkey" PRIMARY KEY ("market_id","key")
);

-- CreateTable
CREATE TABLE "languages"."translation_release" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "release" BIGINT NOT NULL,
    "manifest_hash" VARCHAR(12) NOT NULL,
    "synced_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "translation_release_pkey" PRIMARY KEY ("market_id")
);

-- CreateTable
CREATE TABLE "languages"."translations" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "key" VARCHAR(200) NOT NULL,
    "text" TEXT NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "english_fingerprint" VARCHAR(12) NOT NULL,
    "sensitive" BOOLEAN NOT NULL,
    "version" INTEGER NOT NULL,
    "author_account_id" UUID NOT NULL,
    "approved_by_account_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "translations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "languages"."translation_revisions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "translation_id" UUID NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "key" VARCHAR(200) NOT NULL,
    "version" INTEGER NOT NULL,
    "action" VARCHAR(8) NOT NULL,
    "text" TEXT NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "english_fingerprint" VARCHAR(12) NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID NOT NULL,

    CONSTRAINT "translation_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "languages"."catalogue_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "version" INTEGER NOT NULL,
    "bumped_at" TIMESTAMPTZ(6) NOT NULL,
    "pending" BOOLEAN NOT NULL,

    CONSTRAINT "catalogue_versions_pkey" PRIMARY KEY ("market_id","language")
);

-- CreateIndex
CREATE INDEX "translations_market_id_language_status_idx" ON "languages"."translations"("market_id", "language", "status");

-- CreateIndex
CREATE UNIQUE INDEX "translations_market_id_id_key" ON "languages"."translations"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "translations_market_id_language_key_key" ON "languages"."translations"("market_id", "language", "key");

-- CreateIndex
CREATE INDEX "translation_revisions_market_id_language_changed_by_account_idx" ON "languages"."translation_revisions"("market_id", "language", "changed_by_account_id", "changed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "translation_revisions_market_id_translation_id_version_key" ON "languages"."translation_revisions"("market_id", "translation_id", "version");

-- Hand-written: foreign keys, scope and value checks.
ALTER TABLE "languages"."translations"
  ADD CONSTRAINT "translations_key_fkey" FOREIGN KEY ("market_id", "key")
    REFERENCES "languages"."translation_keys" ("market_id", "key") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "languages"."translation_revisions"
  ADD CONSTRAINT "translation_revisions_translation_fkey" FOREIGN KEY ("market_id", "translation_id")
    REFERENCES "languages"."translations" ("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "languages"."translation_keys"
  ADD CONSTRAINT "translation_keys_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "translation_keys_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "translation_keys_key_check" CHECK ("key" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$'),
  ADD CONSTRAINT "translation_keys_kind_check" CHECK ("kind" IN ('site', 'email')),
  ADD CONSTRAINT "translation_keys_state_check" CHECK ("state" IN ('active', 'obsolete')),
  ADD CONSTRAINT "translation_keys_fingerprint_check" CHECK ("fingerprint" ~ '^[0-9a-f]{12}$'),
  ADD CONSTRAINT "translation_keys_english_check" CHECK (char_length("english") BETWEEN 1 AND 20000),
  ADD CONSTRAINT "translation_keys_release_check" CHECK ("first_release" >= 0 AND "last_release" >= "first_release");

ALTER TABLE "languages"."translation_release"
  ADD CONSTRAINT "translation_release_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "translation_release_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "translation_release_release_check" CHECK ("release" >= 0),
  ADD CONSTRAINT "translation_release_hash_check" CHECK ("manifest_hash" ~ '^[0-9a-f]{12}$');

ALTER TABLE "languages"."translations"
  ADD CONSTRAINT "translations_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "translations_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "translations_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "translations_status_check" CHECK ("status" IN ('draft', 'reviewed', 'needs-approval', 'changed', 'obsolete')),
  ADD CONSTRAINT "translations_text_check" CHECK (char_length("text") BETWEEN 1 AND 20000),
  -- Directional embeddings, overrides and isolates (U+202A to U+202E, U+2066 to U+2069).
  ADD CONSTRAINT "translations_text_bidi_check" CHECK ("text" !~ '[‪-‮⁦-⁩]'),
  ADD CONSTRAINT "translations_fingerprint_check" CHECK ("english_fingerprint" ~ '^[0-9a-f]{12}$'),
  ADD CONSTRAINT "translations_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "translations_updated_at_check" CHECK ("updated_at" >= "created_at"),
  -- Four eyes: whoever approved a text did not write it.
  ADD CONSTRAINT "translations_approver_check" CHECK ("approved_by_account_id" IS NULL OR "approved_by_account_id" <> "author_account_id"),
  -- A text that went live without a second person is not sensitive; a sensitive one was approved.
  ADD CONSTRAINT "translations_reviewed_check" CHECK ("status" <> 'reviewed' OR NOT "sensitive" OR "approved_by_account_id" IS NOT NULL);

ALTER TABLE "languages"."translation_revisions"
  ADD CONSTRAINT "translation_revisions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "translation_revisions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "translation_revisions_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "translation_revisions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "translation_revisions_action_check" CHECK ("action" IN ('save', 'approve')),
  ADD CONSTRAINT "translation_revisions_status_check" CHECK ("status" IN ('draft', 'reviewed', 'needs-approval', 'changed', 'obsolete')),
  ADD CONSTRAINT "translation_revisions_text_check" CHECK (char_length("text") BETWEEN 1 AND 20000),
  ADD CONSTRAINT "translation_revisions_fingerprint_check" CHECK ("english_fingerprint" ~ '^[0-9a-f]{12}$');

ALTER TABLE "languages"."catalogue_versions"
  ADD CONSTRAINT "catalogue_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "catalogue_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "catalogue_versions_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "catalogue_versions_version_check" CHECK ("version" >= 1);

-- The revisions are insert-only, also for the owner (the function is the one phase 3 created).
CREATE TRIGGER "translation_revisions_no_update" BEFORE UPDATE ON "languages"."translation_revisions"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "translation_revisions_no_delete" BEFORE DELETE ON "languages"."translation_revisions"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "translation_revisions_no_truncate" BEFORE TRUNCATE ON "languages"."translation_revisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "languages"."reject_mutation"();

-- Grants. A key is added and its English, fingerprint, state and last release change; a
-- translation is added and its text, status, fingerprint, flags, version and approver change but
-- it is never deleted; the revisions are insert-only; the catalogue version moves.
GRANT SELECT, INSERT, UPDATE ("english", "fingerprint", "state", "last_release", "updated_at")
  ON TABLE "languages"."translation_keys" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("release", "manifest_hash", "synced_at")
  ON TABLE "languages"."translation_release" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("text", "status", "english_fingerprint", "sensitive", "version", "author_account_id", "approved_by_account_id", "updated_at")
  ON TABLE "languages"."translations" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "languages"."translation_revisions" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("version", "bumped_at", "pending")
  ON TABLE "languages"."catalogue_versions" TO "mondapac_app";
