-- Reverts 20261225185910_sellers_submission_agreement. The link between an application and what the
-- seller agreed to is lost; the acceptances themselves stay in legal.seller_acceptances.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "sellers"."business_file_revisions"
  DROP CONSTRAINT "business_file_revisions_agreement_check",
  DROP COLUMN "details_statement_version_no",
  DROP COLUMN "licence_statement_acceptance_id",
  DROP COLUMN "seller_terms_acceptance_id";
