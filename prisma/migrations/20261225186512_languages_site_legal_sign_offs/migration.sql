-- Legal pages in English only (translation plan PR 3.3, ADR-0068 decision 7): the lawyer signs the
-- English of all legal pages once for the Market, not each translation. The sign-offs of translated
-- pages (`legal_sign_offs`) stay as they are and are not read any more.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "languages"."site_legal_sign_offs" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "lawyer_name" TEXT NOT NULL,
    "signed_on" DATE NOT NULL,
    "pages" JSONB NOT NULL,
    "file_key" TEXT NOT NULL,
    "file_sha256" BYTEA NOT NULL,
    "file_size" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID NOT NULL,

    CONSTRAINT "site_legal_sign_offs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "site_legal_sign_offs_market_id_created_at_id_idx" ON "languages"."site_legal_sign_offs"("market_id", "created_at" DESC, "id" DESC);

-- Hand-written: CHECKs, the insert-only triggers and the grants.
ALTER TABLE "languages"."site_legal_sign_offs"
  ADD CONSTRAINT "site_legal_sign_offs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "site_legal_sign_offs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "site_legal_sign_offs_lawyer_name_check" CHECK (char_length("lawyer_name") BETWEEN 1 AND 120 AND "lawyer_name" = btrim("lawyer_name")),
  -- `{"<page>": "<hash of its published content>"}`, at least one page; the page names are the code's.
  ADD CONSTRAINT "site_legal_sign_offs_pages_check" CHECK (
    jsonb_typeof("pages") = 'object' AND "pages" <> '{}'::jsonb
    AND NOT jsonb_path_exists("pages", 'strict $.* ? (!(@ like_regex "^sha256:[0-9a-f]{64}$"))')
    AND NOT jsonb_path_exists("pages", 'strict $.* ? (@.type() != "string")')),
  ADD CONSTRAINT "site_legal_sign_offs_file_key_check" CHECK ("file_key" ~ '^languages/legal-sign-offs/[A-Z][A-Z0-9_]{1,7}/[0-9a-f-]{36}$'),
  ADD CONSTRAINT "site_legal_sign_offs_file_sha256_check" CHECK (octet_length("file_sha256") = 32),
  ADD CONSTRAINT "site_legal_sign_offs_file_size_check" CHECK ("file_size" BETWEEN 1 AND 5242880);

CREATE TRIGGER "site_legal_sign_offs_no_update" BEFORE UPDATE ON "languages"."site_legal_sign_offs"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "site_legal_sign_offs_no_delete" BEFORE DELETE ON "languages"."site_legal_sign_offs"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "site_legal_sign_offs_no_truncate" BEFORE TRUNCATE ON "languages"."site_legal_sign_offs"
  FOR EACH STATEMENT EXECUTE FUNCTION "languages"."reject_mutation"();

GRANT SELECT, INSERT ON TABLE "languages"."site_legal_sign_offs" TO "mondapac_app";

-- Nobody translates a legal page any more, so its words are no texts of the translation store: the
-- keys kept from before and their translations become obsolete, as when a sync drops a text, and no
-- key can become active again (also not by a node of the release before: the lock keeps its sync
-- out until the CHECK stands, and is from the start the one the CHECK needs, so that a unit which has
-- read a key and then writes it cannot deadlock with it). The words stay in the tables.
LOCK TABLE "languages"."translation_keys" IN ACCESS EXCLUSIVE MODE;

UPDATE "languages"."translation_keys" SET "state" = 'obsolete', "updated_at" = greatest("updated_at", now())
  WHERE starts_with("key", 'legal.') AND "state" = 'active';

UPDATE "languages"."translations"
  SET "status" = 'obsolete', "version" = "version" + 1, "updated_at" = greatest("updated_at", now())
  WHERE starts_with("key", 'legal.') AND "status" <> 'obsolete';

ALTER TABLE "languages"."translation_keys"
  ADD CONSTRAINT "translation_keys_legal_obsolete_check"
    CHECK ("state" = 'obsolete' OR NOT starts_with("key", 'legal.'));
