SET lock_timeout = '5s';
-- Catalog: core group plan phase 1. Validates the two checks the previous migration
-- (20261210010000) added NOT VALID, in a transaction of its own: VALIDATE CONSTRAINT takes a SHARE
-- UPDATE EXCLUSIVE lock, so submits keep inserting revisions while the existing rows (all NULL,
-- which a CHECK accepts) are scanned.
ALTER TABLE "catalog"."product_revisions" VALIDATE CONSTRAINT "product_revisions_storage_temperature_check";
ALTER TABLE "catalog"."product_revisions" VALIDATE CONSTRAINT "product_revisions_dangerous_goods_check";
