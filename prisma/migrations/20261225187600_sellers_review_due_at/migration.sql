-- Seller sign-up PR 2.4a (ADR-0071 decision 5): by when an application is answered. The application
-- works it out at submission (business days, holidays and the cut-off of the Market) and never moves it.
-- NULL: no time was promised, as in every revision older than this column.
--
-- Nullable without a default, so the table is not rewritten; the CHECK is added NOT VALID and then
-- validated (data design 9.3), and every existing row holds NULL.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "sellers"."business_file_revisions" ADD COLUMN "review_due_at" TIMESTAMPTZ(6);

-- Hand-written. No grant: the application role may insert a revision and update only its status columns.
ALTER TABLE "sellers"."business_file_revisions"
  ADD CONSTRAINT "business_file_revisions_review_due_check"
  CHECK ("review_due_at" > "created_at") NOT VALID;
ALTER TABLE "sellers"."business_file_revisions" VALIDATE CONSTRAINT "business_file_revisions_review_due_check";
