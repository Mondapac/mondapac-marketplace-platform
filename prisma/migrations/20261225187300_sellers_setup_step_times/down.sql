-- Reverts 20261225187300_sellers_setup_step_times. The recorded times are lost and cannot be worked
-- out again; nothing else reads them.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "sellers"."seller_files"
  DROP COLUMN "step_address_completed_at",
  DROP COLUMN "step_store_completed_at",
  DROP COLUMN "step_business_completed_at";
