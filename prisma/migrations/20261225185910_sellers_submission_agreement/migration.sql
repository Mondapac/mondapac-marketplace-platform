-- Seller sign-up PR 0.5b (VER-11): what the seller agreed to when submitting the application. The two
-- acceptances are plain ids of legal.seller_acceptances, written by `legal` before the submission
-- (no foreign key across modules); the third column is the version of "These details are true.".
-- The member who agreed is author_account_id, which every revision already has.
--
-- Every column is nullable without a default, so the table is not rewritten; the CHECK is added NOT
-- VALID and then validated (data design 9.3), and every existing row holds NULL in all three.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "sellers"."business_file_revisions"
  ADD COLUMN "seller_terms_acceptance_id" UUID,
  ADD COLUMN "licence_statement_acceptance_id" UUID,
  ADD COLUMN "details_statement_version_no" INTEGER;

-- Hand-written: all three or none; a revision older than the ticks holds none. No grant: the
-- application role may insert a revision and update only its status columns.
ALTER TABLE "sellers"."business_file_revisions"
  ADD CONSTRAINT "business_file_revisions_agreement_check" CHECK (
    num_nonnulls("seller_terms_acceptance_id", "licence_statement_acceptance_id",
                 "details_statement_version_no") IN (0, 3)
    AND ("details_statement_version_no" IS NULL OR (
      "details_statement_version_no" >= 1
      AND "seller_terms_acceptance_id" <> "licence_statement_acceptance_id"))) NOT VALID;
ALTER TABLE "sellers"."business_file_revisions" VALIDATE CONSTRAINT "business_file_revisions_agreement_check";
