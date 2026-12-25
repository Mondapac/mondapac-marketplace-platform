-- Seller sign-up PR 0.3 (ADR-0071 decision 4): the seller's answer to "are you registered for the
-- indirect tax?" on the draft and on the submitted revision. The tax period itself is written from
-- the revision when it is approved (tax_registration_periods, unchanged).
--
-- Every new column is nullable without a default, so no table is rewritten; the CHECKs are added NOT
-- VALID and then validated (data design 9.3), and every existing row holds NULL in every new column.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "sellers"."seller_files"
  ADD COLUMN "registered_for_indirect_tax" BOOLEAN,
  ADD COLUMN "tax_effective_from_local" DATE;

-- AlterTable
ALTER TABLE "sellers"."business_file_revisions"
  ADD COLUMN "registered_for_indirect_tax" BOOLEAN,
  ADD COLUMN "tax_effective_from_local" DATE,
  ADD COLUMN "tax_effective_zone" TEXT;

-- Hand-written: a date exists exactly for a yes, and is a plausible one.
ALTER TABLE "sellers"."seller_files"
  ADD CONSTRAINT "seller_files_tax_answer_check" CHECK (
    ("tax_effective_from_local" IS NOT NULL) = ("registered_for_indirect_tax" IS TRUE)
    AND ("tax_effective_from_local" IS NULL OR "tax_effective_from_local" >= DATE '1970-01-01')) NOT VALID;
ALTER TABLE "sellers"."seller_files" VALIDATE CONSTRAINT "seller_files_tax_answer_check";

-- Hand-written: the same on the revision, whose answer always has the zone its date is read in. A
-- revision older than the question holds none of the three. No grant: the application role may insert
-- a revision and update only its status columns, so the answer never changes after the submission.
ALTER TABLE "sellers"."business_file_revisions"
  ADD CONSTRAINT "business_file_revisions_tax_answer_check" CHECK (
    ("tax_effective_from_local" IS NOT NULL) = ("registered_for_indirect_tax" IS TRUE)
    AND ("tax_effective_from_local" IS NULL OR "tax_effective_from_local" >= DATE '1970-01-01')
    AND ("registered_for_indirect_tax" IS NULL) = ("tax_effective_zone" IS NULL)
    AND ("tax_effective_zone" IS NULL OR (
      "tax_effective_zone" ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$'
      AND char_length("tax_effective_zone") <= 64))) NOT VALID;
ALTER TABLE "sellers"."business_file_revisions" VALIDATE CONSTRAINT "business_file_revisions_tax_answer_check";

-- Hand-written: a seller approved without an answer is flagged for an admin.
ALTER TABLE "sellers"."admin_flags" DROP CONSTRAINT "admin_flags_code_check";
ALTER TABLE "sellers"."admin_flags"
  ADD CONSTRAINT "admin_flags_code_check" CHECK (
    "code" IN ('identifier-claim-conflict', 'tax-registration-missing')) NOT VALID;
ALTER TABLE "sellers"."admin_flags" VALIDATE CONSTRAINT "admin_flags_code_check";

-- The answer is a mandatory part of the draft: `draft_complete` of the open drafts nobody has saved
-- since is recomputed, as 20261225185520_sellers_activity_part did. The version stays, so a save under
-- way does not fail for it. The flag only feeds the admin's "Incomplete" tab and the panel's Submit
-- link; an application submitted before stays pending and can be approved.
UPDATE "sellers"."seller_files"
   SET "draft_complete" = false
 WHERE "draft_complete"
   AND "approved_revision_id" IS NULL;
