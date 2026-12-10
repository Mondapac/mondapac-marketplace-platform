SET lock_timeout = '5s';
-- Catalog: core group plan phase 2. Validates the check the previous migration (20261210050000)
-- added NOT VALID, in a transaction of its own: VALIDATE CONSTRAINT takes a SHARE UPDATE EXCLUSIVE
-- lock, so submits keep inserting variant rows while the existing rows (both columns NULL, which the
-- check accepts) are scanned.
ALTER TABLE "catalog"."product_revision_variants" VALIDATE CONSTRAINT "product_revision_variants_net_quantity_check";
