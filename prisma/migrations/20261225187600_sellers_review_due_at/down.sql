-- Reverts 20261225187600_sellers_review_due_at. The times promised to sellers who wait are lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "sellers"."business_file_revisions"
  DROP CONSTRAINT "business_file_revisions_review_due_check",
  DROP COLUMN "review_due_at";
