-- The flag "Needs human review" on the names of the fixed lists: categories, attributes, attribute values,
-- tags and certificate types (ADR-0068 decision 5, owner decision of 30 Dec 2026). The names stay in the
-- schemas that own them; a row here says which words, in which language, a specialist has to look at. A new
-- table only: a node of the release before never reads or writes it.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "languages"."fixed_text_flags" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "ref" TEXT NOT NULL,
    "text_hash" VARCHAR(12) NOT NULL,
    "flagged_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fixed_text_flags_pkey" PRIMARY KEY ("market_id","language","ref")
);

-- Hand-written: scope and value checks.
ALTER TABLE "languages"."fixed_text_flags"
  ADD CONSTRAINT "fixed_text_flags_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "fixed_text_flags_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "fixed_text_flags_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "fixed_text_flags_ref_check" CHECK (
    char_length("ref") <= 400 AND "ref" ~ '^(category|attribute|value|tag|certificate):[^[:space:][:cntrl:]]+$'),
  ADD CONSTRAINT "fixed_text_flags_text_hash_check" CHECK ("text_hash" ~ '^[0-9a-f]{12}$');

-- A flag is written, replaced as a whole and taken off; no column is ever updated.
GRANT SELECT, INSERT, DELETE ON TABLE "languages"."fixed_text_flags" TO "mondapac_app";
