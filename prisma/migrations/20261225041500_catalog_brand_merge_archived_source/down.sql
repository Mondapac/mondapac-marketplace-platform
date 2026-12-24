-- Reverses 20261225041500_catalog_brand_merge_archived_source (docs/design/data/catalog.md 8.3).
-- Development and CI only: a merge of an archived brand is kept as a merge of an active one, so its
-- Undo would bring the brand back live.
UPDATE "catalog"."brand_merges" SET "source_prior_status" = 'active'
 WHERE "source_prior_status" = 'archived';
ALTER TABLE "catalog"."brand_merges"
  DROP CONSTRAINT "brand_merges_source_prior_status_check",
  ADD CONSTRAINT "brand_merges_source_prior_status_check"
    CHECK ("source_prior_status" IN ('draft', 'active'));
