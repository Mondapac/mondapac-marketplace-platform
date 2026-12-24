-- Brands upgrade, what the design left (design admin/brands-upgrade v3 section 6): a refused Restore
-- offers to merge the archived brand into the brand that took its name or a spelling. The merge
-- record then says `archived` as the status before the merge, so its Undo leaves the brand archived.
-- Only the CHECK widens: no row changes and every present row passes, so the scan of this small
-- table (one row per merge) is the whole cost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "catalog"."brand_merges"
  DROP CONSTRAINT "brand_merges_source_prior_status_check",
  ADD CONSTRAINT "brand_merges_source_prior_status_check"
    CHECK ("source_prior_status" IN ('draft', 'active', 'archived'));
