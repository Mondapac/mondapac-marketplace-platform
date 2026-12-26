-- The tax category of a product against its catalogue category (ADR-0073 decision 8; tax section
-- PR 1.4): the author's reason for another tax category and what the category gave at submit, on the
-- revision; the reviewer's reason, on the decision. All NULL on every row stored before this
-- migration: revisions and decisions are insert-only, and what was not recorded stays unknown.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- product_revisions is locked first, here and in down.sql: an approval reads the revision and then
-- writes the decision, so the other order could deadlock with one.
-- AlterTable
ALTER TABLE "catalog"."product_revisions" ADD COLUMN     "tax_default_choice" TEXT,
ADD COLUMN     "tax_default_code" TEXT,
ADD COLUMN     "tax_reason" TEXT;

-- AlterTable
ALTER TABLE "catalog"."product_revision_decisions" ADD COLUMN     "tax_reason" TEXT;

-- Hand-written checks, added NOT VALID: this migration holds the ACCESS EXCLUSIVE lock of ADD
-- COLUMN to its end, so it does not scan the existing rows. The next migration (20261225187210)
-- validates them under a lock that lets submits go on. New rows are checked from now on.
ALTER TABLE "catalog"."product_revisions"
  ADD CONSTRAINT "product_revisions_tax_reason_check"
    CHECK (char_length("tax_reason") BETWEEN 10 AND 500) NOT VALID,
  ADD CONSTRAINT "product_revisions_tax_default_choice_check"
    CHECK ("tax_default_choice" IN ('tax-category', 'seller-chooses')) NOT VALID,
  ADD CONSTRAINT "product_revisions_tax_default_code_with_choice_check"
    CHECK (("tax_default_choice" IS NOT DISTINCT FROM 'tax-category') = ("tax_default_code" IS NOT NULL)) NOT VALID,
  ADD CONSTRAINT "product_revisions_tax_default_code_check"
    CHECK ("tax_default_code" ~ '^[a-z][a-z0-9_-]{0,63}$') NOT VALID;

ALTER TABLE "catalog"."product_revision_decisions"
  ADD CONSTRAINT "product_revision_decisions_tax_reason_check"
    CHECK (char_length("tax_reason") BETWEEN 10 AND 500) NOT VALID,
  ADD CONSTRAINT "product_revision_decisions_tax_reason_published_check"
    CHECK ("tax_reason" IS NULL OR "outcome" = 'published') NOT VALID;

-- Both tables stay insert-only (INSERT, SELECT for mondapac_app): no grant changes.
