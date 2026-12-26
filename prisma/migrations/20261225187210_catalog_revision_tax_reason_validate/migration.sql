-- Validates the checks the previous migration (20261225187200) added NOT VALID, in a transaction of
-- its own: VALIDATE CONSTRAINT takes a SHARE UPDATE EXCLUSIVE lock, so submits and decisions go on
-- while the existing rows (all NULL) are scanned.
SET lock_timeout = '5s';
SET statement_timeout = '10min';

ALTER TABLE "catalog"."product_revisions" VALIDATE CONSTRAINT "product_revisions_tax_reason_check";
ALTER TABLE "catalog"."product_revisions" VALIDATE CONSTRAINT "product_revisions_tax_default_choice_check";
ALTER TABLE "catalog"."product_revisions" VALIDATE CONSTRAINT "product_revisions_tax_default_code_with_choice_check";
ALTER TABLE "catalog"."product_revisions" VALIDATE CONSTRAINT "product_revisions_tax_default_code_check";
ALTER TABLE "catalog"."product_revision_decisions" VALIDATE CONSTRAINT "product_revision_decisions_tax_reason_check";
ALTER TABLE "catalog"."product_revision_decisions" VALIDATE CONSTRAINT "product_revision_decisions_tax_reason_published_check";
