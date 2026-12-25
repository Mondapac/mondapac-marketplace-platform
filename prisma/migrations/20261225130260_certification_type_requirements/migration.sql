-- The seller guide and the requirements of a certification type (certificate structure build brief
-- 1.1a; data design docs/design/data/certification.md 3.3a): what a seller reads and answers when
-- applying, per type revision. One new nullable column and four new empty tables: no existing row
-- is rewritten, and a revision saved before this migration has no guide and no requirements.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "certification"."type_revision_texts" ADD COLUMN "seller_guide" TEXT;

-- CreateTable
CREATE TABLE "certification"."type_requirements" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "type_revision_id" UUID NOT NULL,
    "requirement_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL,
    "position" SMALLINT NOT NULL,

    CONSTRAINT "type_requirements_pkey" PRIMARY KEY ("market_id","type_revision_id","requirement_key")
);

-- CreateTable
CREATE TABLE "certification"."type_requirement_texts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "type_revision_id" UUID NOT NULL,
    "requirement_key" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "help" TEXT,

    CONSTRAINT "type_requirement_texts_pkey" PRIMARY KEY ("market_id","type_revision_id","requirement_key","locale")
);

-- CreateTable
CREATE TABLE "certification"."type_requirement_choices" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "type_revision_id" UUID NOT NULL,
    "requirement_key" TEXT NOT NULL,
    "choice_key" TEXT NOT NULL,
    "position" SMALLINT NOT NULL,

    CONSTRAINT "type_requirement_choices_pkey" PRIMARY KEY ("market_id","type_revision_id","requirement_key","choice_key")
);

-- CreateTable
CREATE TABLE "certification"."type_requirement_choice_labels" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "type_revision_id" UUID NOT NULL,
    "requirement_key" TEXT NOT NULL,
    "choice_key" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "label" TEXT NOT NULL,

    CONSTRAINT "type_requirement_choice_labels_pkey" PRIMARY KEY ("market_id","type_revision_id","requirement_key","choice_key","locale")
);

-- CreateIndex
CREATE UNIQUE INDEX "type_requirements_market_id_type_revision_id_position_key" ON "certification"."type_requirements"("market_id", "type_revision_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "type_requirement_choices_market_id_type_revision_id_require_key" ON "certification"."type_requirement_choices"("market_id", "type_revision_id", "requirement_key", "position");

-- AddForeignKey
ALTER TABLE "certification"."type_requirements" ADD CONSTRAINT "type_requirements_market_id_type_revision_id_fkey" FOREIGN KEY ("market_id", "type_revision_id") REFERENCES "certification"."certification_type_revisions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."type_requirement_texts" ADD CONSTRAINT "type_requirement_texts_market_id_type_revision_id_requirem_fkey" FOREIGN KEY ("market_id", "type_revision_id", "requirement_key") REFERENCES "certification"."type_requirements"("market_id", "type_revision_id", "requirement_key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."type_requirement_choices" ADD CONSTRAINT "type_requirement_choices_market_id_type_revision_id_requir_fkey" FOREIGN KEY ("market_id", "type_revision_id", "requirement_key") REFERENCES "certification"."type_requirements"("market_id", "type_revision_id", "requirement_key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."type_requirement_choice_labels" ADD CONSTRAINT "type_requirement_choice_labels_market_id_type_revision_id__fkey" FOREIGN KEY ("market_id", "type_revision_id", "requirement_key", "choice_key") REFERENCES "certification"."type_requirement_choices"("market_id", "type_revision_id", "requirement_key", "choice_key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- CHECK constraints, triggers and grants (database-designer): data design 3.3a, 6.1 and 8. The new
-- column is all NULL, so its CHECK is plain. Clear free text (S7) as in 20261008201949; the guide
-- and the help may have line breaks (\n only).
ALTER TABLE "certification"."type_revision_texts"
  ADD CONSTRAINT "type_revision_texts_seller_guide_check" CHECK (
    char_length("seller_guide") BETWEEN 1 AND 1000
    AND "seller_guide" = btrim("seller_guide", E' \n')
    AND "seller_guide" !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]');

ALTER TABLE "certification"."type_requirements"
  ADD CONSTRAINT "type_requirements_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "type_requirements_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "type_requirements_requirement_key_check" CHECK ("requirement_key" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "type_requirements_kind_check" CHECK ("kind" IN ('confirmation', 'short-text', 'date', 'choice', 'file')),
  ADD CONSTRAINT "type_requirements_position_check" CHECK ("position" BETWEEN 1 AND 12);

ALTER TABLE "certification"."type_requirement_texts"
  ADD CONSTRAINT "type_requirement_texts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "type_requirement_texts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "type_requirement_texts_locale_check" CHECK ("locale" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2}|-[0-9]{3})?$'),
  ADD CONSTRAINT "type_requirement_texts_title_check" CHECK (
    char_length("title") BETWEEN 1 AND 120
    AND "title" = btrim("title")
    AND "title" !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]'),
  ADD CONSTRAINT "type_requirement_texts_help_check" CHECK (
    char_length("help") BETWEEN 1 AND 300
    AND "help" = btrim("help", E' \n')
    AND "help" !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]');

ALTER TABLE "certification"."type_requirement_choices"
  ADD CONSTRAINT "type_requirement_choices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "type_requirement_choices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "type_requirement_choices_choice_key_check" CHECK ("choice_key" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "type_requirement_choices_position_check" CHECK ("position" BETWEEN 1 AND 10);

ALTER TABLE "certification"."type_requirement_choice_labels"
  ADD CONSTRAINT "type_requirement_choice_labels_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "type_requirement_choice_labels_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "type_requirement_choice_labels_locale_check" CHECK ("locale" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2}|-[0-9]{3})?$'),
  ADD CONSTRAINT "type_requirement_choice_labels_label_check" CHECK (
    char_length("label") BETWEEN 1 AND 80
    AND "label" = btrim("label")
    AND "label" !~ '[\u0001-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]');

-- Append-only (CE3): the trigger function of migration 1. Content only in the transaction that
-- inserts its revision (3.20): the guard function of 20261008201949.
CREATE TRIGGER "type_requirements_no_update_delete"
  BEFORE UPDATE OR DELETE ON "certification"."type_requirements"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_requirements_no_truncate"
  BEFORE TRUNCATE ON "certification"."type_requirements"
  FOR EACH STATEMENT EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_requirements_revision_open"
  BEFORE INSERT ON "certification"."type_requirements"
  FOR EACH ROW EXECUTE FUNCTION "certification"."revision_content_guard_insert"();
CREATE TRIGGER "type_requirement_texts_no_update_delete"
  BEFORE UPDATE OR DELETE ON "certification"."type_requirement_texts"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_requirement_texts_no_truncate"
  BEFORE TRUNCATE ON "certification"."type_requirement_texts"
  FOR EACH STATEMENT EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_requirement_texts_revision_open"
  BEFORE INSERT ON "certification"."type_requirement_texts"
  FOR EACH ROW EXECUTE FUNCTION "certification"."revision_content_guard_insert"();
CREATE TRIGGER "type_requirement_choices_no_update_delete"
  BEFORE UPDATE OR DELETE ON "certification"."type_requirement_choices"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_requirement_choices_no_truncate"
  BEFORE TRUNCATE ON "certification"."type_requirement_choices"
  FOR EACH STATEMENT EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_requirement_choices_revision_open"
  BEFORE INSERT ON "certification"."type_requirement_choices"
  FOR EACH ROW EXECUTE FUNCTION "certification"."revision_content_guard_insert"();
CREATE TRIGGER "type_requirement_choice_labels_no_update_delete"
  BEFORE UPDATE OR DELETE ON "certification"."type_requirement_choice_labels"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_requirement_choice_labels_no_truncate"
  BEFORE TRUNCATE ON "certification"."type_requirement_choice_labels"
  FOR EACH STATEMENT EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "type_requirement_choice_labels_revision_open"
  BEFORE INSERT ON "certification"."type_requirement_choice_labels"
  FOR EACH ROW EXECUTE FUNCTION "certification"."revision_content_guard_insert"();

-- Grants. The new column is covered by the table-level SELECT and INSERT of type_revision_texts.
GRANT SELECT, INSERT ON TABLE "certification"."type_requirements" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "certification"."type_requirement_texts" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "certification"."type_requirement_choices" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "certification"."type_requirement_choice_labels" TO "mondapac_app";
