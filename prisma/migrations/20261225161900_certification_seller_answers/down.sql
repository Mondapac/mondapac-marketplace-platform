-- Reverses 20261225161900_certification_seller_answers (docs/design/data/certification.md 9.3): the
-- grants, the triggers, the tables, then the columns and the unique keys their foreign keys used.
-- Every answer, and which requirement a file answers, is lost; the files themselves stay.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE SELECT, INSERT ON TABLE "certification"."seller_submission_answers" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "certification"."seller_certification_draft_answers" FROM "mondapac_app";
DROP TRIGGER "seller_submission_answers_no_truncate" ON "certification"."seller_submission_answers";
DROP TRIGGER "seller_submission_answers_no_update_delete" ON "certification"."seller_submission_answers";
DROP TABLE "certification"."seller_submission_answers";
DROP TABLE "certification"."seller_certification_draft_answers";
ALTER TABLE "certification"."seller_submission_documents"
  DROP CONSTRAINT "seller_submission_documents_requirement_check",
  DROP CONSTRAINT "seller_submission_documents_requirement_fkey",
  DROP CONSTRAINT "seller_submission_documents_type_revision_fkey",
  DROP COLUMN "requirement_key",
  DROP COLUMN "type_revision_id";
ALTER TABLE "certification"."seller_certification_draft_documents"
  DROP CONSTRAINT "seller_certification_draft_documents_requirement_check",
  DROP CONSTRAINT "seller_draft_documents_requirement_fkey",
  DROP CONSTRAINT "seller_draft_documents_type_revision_fkey",
  DROP COLUMN "requirement_key",
  DROP COLUMN "type_revision_id";
ALTER TABLE "certification"."seller_certifications"
  DROP CONSTRAINT "seller_certifications_market_id_type_id_draft_type_revisio_fkey",
  DROP COLUMN "draft_type_revision_id";
DROP INDEX "certification"."type_requirements_key_kind_key";
DROP INDEX "certification"."seller_cert_submissions_id_type_revision_key";
