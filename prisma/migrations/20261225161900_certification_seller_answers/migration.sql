-- The seller's answers to the requirements of a certification type (certificate structure build
-- brief 1.3; data design docs/design/data/certification.md 3.5a): on the draft and, insert-only, on
-- the submission, with the type revision the draft's seller has seen and the requirement a file
-- answers. Two new empty tables and nullable columns: no existing row is rewritten, and a draft or
-- a submission older than this migration has no answers and no requirement files.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "certification"."seller_certifications" ADD COLUMN     "draft_type_revision_id" UUID;

-- AlterTable
ALTER TABLE "certification"."seller_certification_draft_documents" ADD COLUMN     "requirement_key" TEXT,
ADD COLUMN     "type_revision_id" UUID;

-- AlterTable
ALTER TABLE "certification"."seller_submission_documents" ADD COLUMN     "requirement_key" TEXT,
ADD COLUMN     "type_revision_id" UUID;

-- CreateTable
CREATE TABLE "certification"."seller_certification_draft_answers" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_certification_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "type_revision_id" UUID NOT NULL,
    "requirement_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "confirmed" BOOLEAN,
    "text_ciphertext" TEXT,
    "answer_date" DATE,
    "choice_key" TEXT,

    CONSTRAINT "seller_certification_draft_answers_pkey" PRIMARY KEY ("market_id","seller_certification_id","requirement_key")
);

-- CreateTable
CREATE TABLE "certification"."seller_submission_answers" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "submission_id" UUID NOT NULL,
    "type_revision_id" UUID NOT NULL,
    "requirement_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "confirmed" BOOLEAN,
    "text_ciphertext" TEXT,
    "answer_date" DATE,
    "choice_key" TEXT,

    CONSTRAINT "seller_submission_answers_pkey" PRIMARY KEY ("market_id","submission_id","requirement_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "seller_cert_submissions_id_type_revision_key" ON "certification"."seller_certification_submissions"("market_id", "id", "type_revision_id");

-- CreateIndex
CREATE UNIQUE INDEX "type_requirements_key_kind_key" ON "certification"."type_requirements"("market_id", "type_revision_id", "requirement_key", "kind");

-- AddForeignKey
ALTER TABLE "certification"."seller_certifications" ADD CONSTRAINT "seller_certifications_market_id_type_id_draft_type_revisio_fkey" FOREIGN KEY ("market_id", "type_id", "draft_type_revision_id") REFERENCES "certification"."certification_type_revisions"("market_id", "type_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;

-- AddForeignKey
ALTER TABLE "certification"."seller_certification_draft_documents" ADD CONSTRAINT "seller_draft_documents_type_revision_fkey" FOREIGN KEY ("market_id", "type_id", "type_revision_id") REFERENCES "certification"."certification_type_revisions"("market_id", "type_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;

-- AddForeignKey
ALTER TABLE "certification"."seller_certification_draft_documents" ADD CONSTRAINT "seller_draft_documents_requirement_fkey" FOREIGN KEY ("market_id", "type_revision_id", "requirement_key") REFERENCES "certification"."type_requirements"("market_id", "type_revision_id", "requirement_key") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;

-- AddForeignKey
ALTER TABLE "certification"."seller_submission_documents" ADD CONSTRAINT "seller_submission_documents_type_revision_fkey" FOREIGN KEY ("market_id", "submission_id", "type_revision_id") REFERENCES "certification"."seller_certification_submissions"("market_id", "id", "type_revision_id") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;

-- AddForeignKey
ALTER TABLE "certification"."seller_submission_documents" ADD CONSTRAINT "seller_submission_documents_requirement_fkey" FOREIGN KEY ("market_id", "type_revision_id", "requirement_key") REFERENCES "certification"."type_requirements"("market_id", "type_revision_id", "requirement_key") ON DELETE RESTRICT ON UPDATE RESTRICT NOT VALID;

-- AddForeignKey
ALTER TABLE "certification"."seller_certification_draft_answers" ADD CONSTRAINT "seller_draft_answers_certificate_fkey" FOREIGN KEY ("market_id", "seller_certification_id", "type_id") REFERENCES "certification"."seller_certifications"("market_id", "id", "type_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."seller_certification_draft_answers" ADD CONSTRAINT "seller_draft_answers_type_revision_fkey" FOREIGN KEY ("market_id", "type_id", "type_revision_id") REFERENCES "certification"."certification_type_revisions"("market_id", "type_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."seller_certification_draft_answers" ADD CONSTRAINT "seller_draft_answers_requirement_fkey" FOREIGN KEY ("market_id", "type_revision_id", "requirement_key", "kind") REFERENCES "certification"."type_requirements"("market_id", "type_revision_id", "requirement_key", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."seller_certification_draft_answers" ADD CONSTRAINT "seller_draft_answers_choice_fkey" FOREIGN KEY ("market_id", "type_revision_id", "requirement_key", "choice_key") REFERENCES "certification"."type_requirement_choices"("market_id", "type_revision_id", "requirement_key", "choice_key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."seller_submission_answers" ADD CONSTRAINT "seller_submission_answers_submission_fkey" FOREIGN KEY ("market_id", "submission_id", "type_revision_id") REFERENCES "certification"."seller_certification_submissions"("market_id", "id", "type_revision_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."seller_submission_answers" ADD CONSTRAINT "seller_submission_answers_requirement_fkey" FOREIGN KEY ("market_id", "type_revision_id", "requirement_key", "kind") REFERENCES "certification"."type_requirements"("market_id", "type_revision_id", "requirement_key", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "certification"."seller_submission_answers" ADD CONSTRAINT "seller_submission_answers_choice_fkey" FOREIGN KEY ("market_id", "type_revision_id", "requirement_key", "choice_key") REFERENCES "certification"."type_requirement_choices"("market_id", "type_revision_id", "requirement_key", "choice_key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- CHECK constraints, triggers and grants (database-designer): data design 3.5a, 6.1 and 8. The new
-- constraints of existing tables are added NOT VALID and validated after (their columns are all
-- NULL).
ALTER TABLE "certification"."seller_certification_draft_documents"
  ADD CONSTRAINT "seller_certification_draft_documents_requirement_check" CHECK (
    ("type_revision_id" IS NULL) = ("requirement_key" IS NULL)) NOT VALID;
ALTER TABLE "certification"."seller_submission_documents"
  ADD CONSTRAINT "seller_submission_documents_requirement_check" CHECK (
    ("type_revision_id" IS NULL) = ("requirement_key" IS NULL)) NOT VALID;
ALTER TABLE "certification"."seller_certifications" VALIDATE CONSTRAINT "seller_certifications_market_id_type_id_draft_type_revisio_fkey";
ALTER TABLE "certification"."seller_certification_draft_documents" VALIDATE CONSTRAINT "seller_draft_documents_type_revision_fkey";
ALTER TABLE "certification"."seller_certification_draft_documents" VALIDATE CONSTRAINT "seller_draft_documents_requirement_fkey";
ALTER TABLE "certification"."seller_submission_documents" VALIDATE CONSTRAINT "seller_submission_documents_type_revision_fkey";
ALTER TABLE "certification"."seller_submission_documents" VALIDATE CONSTRAINT "seller_submission_documents_requirement_fkey";
ALTER TABLE "certification"."seller_certification_draft_documents" VALIDATE CONSTRAINT "seller_certification_draft_documents_requirement_check";
ALTER TABLE "certification"."seller_submission_documents" VALIDATE CONSTRAINT "seller_submission_documents_requirement_check";

-- One value, in the column of the answer's kind. The kind itself is the requirement's (foreign
-- key), and a file requirement has no row here: its answer is a document link.
ALTER TABLE "certification"."seller_certification_draft_answers"
  ADD CONSTRAINT "seller_certification_draft_answers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_certification_draft_answers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_certification_draft_answers_kind_check" CHECK ("kind" IN ('confirmation', 'short-text', 'date', 'choice')),
  ADD CONSTRAINT "seller_certification_draft_answers_value_check" CHECK (
    num_nonnulls("confirmed", "text_ciphertext", "answer_date", "choice_key") = 1
    AND CASE "kind"
      WHEN 'confirmation' THEN "confirmed" IS TRUE
      WHEN 'short-text' THEN "text_ciphertext" IS NOT NULL
      WHEN 'date' THEN "answer_date" IS NOT NULL
      WHEN 'choice' THEN "choice_key" IS NOT NULL
      ELSE FALSE END),
  ADD CONSTRAINT "seller_certification_draft_answers_text_ciphertext_check" CHECK (
    "text_ciphertext" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("text_ciphertext") BETWEEN 41 AND 2048);

ALTER TABLE "certification"."seller_submission_answers"
  ADD CONSTRAINT "seller_submission_answers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_submission_answers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_submission_answers_kind_check" CHECK ("kind" IN ('confirmation', 'short-text', 'date', 'choice')),
  ADD CONSTRAINT "seller_submission_answers_value_check" CHECK (
    num_nonnulls("confirmed", "text_ciphertext", "answer_date", "choice_key") = 1
    AND CASE "kind"
      WHEN 'confirmation' THEN "confirmed" IS TRUE
      WHEN 'short-text' THEN "text_ciphertext" IS NOT NULL
      WHEN 'date' THEN "answer_date" IS NOT NULL
      WHEN 'choice' THEN "choice_key" IS NOT NULL
      ELSE FALSE END),
  ADD CONSTRAINT "seller_submission_answers_text_ciphertext_check" CHECK (
    "text_ciphertext" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("text_ciphertext") BETWEEN 41 AND 2048);

-- Append-only (CE3): the trigger function of migration 1.
CREATE TRIGGER "seller_submission_answers_no_update_delete"
  BEFORE UPDATE OR DELETE ON "certification"."seller_submission_answers"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE TRIGGER "seller_submission_answers_no_truncate"
  BEFORE TRUNCATE ON "certification"."seller_submission_answers"
  FOR EACH STATEMENT EXECUTE FUNCTION "certification"."reject_mutation"();

-- Grants. The new columns are covered by the table-level grants of their tables.
GRANT SELECT, INSERT, DELETE ON TABLE "certification"."seller_certification_draft_answers" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "certification"."seller_submission_answers" TO "mondapac_app";
