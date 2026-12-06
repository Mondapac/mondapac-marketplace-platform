-- Language module build phase 10 (ADR-0057 decision 7): the publish gate's sign-offs. A lawyer's
-- sign-off of each legal page's translation (with the English and the Reviewed translation it
-- was signed against, and the approval file), and the native reviewer's one-time sign-off of a
-- language. Both insert-only.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE "languages"."legal_sign_offs" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language_id" UUID NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "page" VARCHAR(16) NOT NULL,
    "lawyer_name" TEXT NOT NULL,
    "signed_on" DATE NOT NULL,
    "english_fingerprint" VARCHAR(12) NOT NULL,
    "translation_fingerprint" VARCHAR(12) NOT NULL,
    "file_key" TEXT NOT NULL,
    "file_sha256" BYTEA NOT NULL,
    "file_size" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID NOT NULL,

    CONSTRAINT "legal_sign_offs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "languages"."native_reviews" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language_id" UUID NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "reviewer_account_id" UUID NOT NULL,
    "signed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "native_reviews_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "legal_sign_offs_market_id_language_id_page_created_at_idx" ON "languages"."legal_sign_offs"("market_id", "language_id", "page", "created_at" DESC);

CREATE UNIQUE INDEX "native_reviews_market_id_language_id_key" ON "languages"."native_reviews"("market_id", "language_id");

ALTER TABLE "languages"."legal_sign_offs"
  ADD CONSTRAINT "legal_sign_offs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "legal_sign_offs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "legal_sign_offs_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "legal_sign_offs_page_check" CHECK ("page" IN ('terms', 'privacy', 'cookies')),
  ADD CONSTRAINT "legal_sign_offs_lawyer_name_check" CHECK (char_length("lawyer_name") BETWEEN 1 AND 120 AND "lawyer_name" = btrim("lawyer_name")),
  ADD CONSTRAINT "legal_sign_offs_english_fingerprint_check" CHECK ("english_fingerprint" ~ '^[0-9a-f]{12}$'),
  ADD CONSTRAINT "legal_sign_offs_translation_fingerprint_check" CHECK ("translation_fingerprint" ~ '^[0-9a-f]{12}$'),
  ADD CONSTRAINT "legal_sign_offs_file_key_check" CHECK ("file_key" ~ '^languages/legal-sign-offs/[A-Z][A-Z0-9_]{1,7}/[0-9a-f-]{36}$'),
  ADD CONSTRAINT "legal_sign_offs_file_sha256_check" CHECK (octet_length("file_sha256") = 32),
  ADD CONSTRAINT "legal_sign_offs_file_size_check" CHECK ("file_size" BETWEEN 1 AND 5242880);

ALTER TABLE "languages"."native_reviews"
  ADD CONSTRAINT "native_reviews_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "native_reviews_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "native_reviews_language_check" CHECK ("language" ~ '^[a-z]{2,3}$');

-- Insert-only: "languages"."reject_mutation"() comes from 20261206010000_languages_market_languages.
CREATE TRIGGER "legal_sign_offs_no_update" BEFORE UPDATE ON "languages"."legal_sign_offs"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "legal_sign_offs_no_delete" BEFORE DELETE ON "languages"."legal_sign_offs"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "legal_sign_offs_no_truncate" BEFORE TRUNCATE ON "languages"."legal_sign_offs"
  FOR EACH STATEMENT EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "native_reviews_no_update" BEFORE UPDATE ON "languages"."native_reviews"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "native_reviews_no_delete" BEFORE DELETE ON "languages"."native_reviews"
  FOR EACH ROW EXECUTE FUNCTION "languages"."reject_mutation"();
CREATE TRIGGER "native_reviews_no_truncate" BEFORE TRUNCATE ON "languages"."native_reviews"
  FOR EACH STATEMENT EXECUTE FUNCTION "languages"."reject_mutation"();

GRANT SELECT, INSERT ON TABLE "languages"."legal_sign_offs" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "languages"."native_reviews" TO "mondapac_app";
