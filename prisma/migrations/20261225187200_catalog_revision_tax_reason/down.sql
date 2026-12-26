-- Reverses 20261225187200_catalog_revision_tax_reason. The reasons and the recorded defaults are lost;
-- no product or price changes.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- product_revisions first, as in migration.sql: the lock order of an approval.
ALTER TABLE "catalog"."product_revisions"
  DROP CONSTRAINT "product_revisions_tax_default_code_check",
  DROP CONSTRAINT "product_revisions_tax_default_code_with_choice_check",
  DROP CONSTRAINT "product_revisions_tax_default_choice_check",
  DROP CONSTRAINT "product_revisions_tax_reason_check",
  DROP COLUMN "tax_reason",
  DROP COLUMN "tax_default_code",
  DROP COLUMN "tax_default_choice";

ALTER TABLE "catalog"."product_revision_decisions"
  DROP CONSTRAINT "product_revision_decisions_tax_reason_published_check",
  DROP CONSTRAINT "product_revision_decisions_tax_reason_check",
  DROP COLUMN "tax_reason";
