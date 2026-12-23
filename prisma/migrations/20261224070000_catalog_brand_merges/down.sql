-- Reverses 20261224070000_catalog_brand_merges (docs/design/data/catalog.md 8.3).
-- Development and CI only: the merge records are lost, so no merge made since can be undone; the
-- brands and products themselves keep the merge.
REVOKE ALL ON TABLE "catalog"."brand_merge_moves" FROM "mondapac_app";
REVOKE ALL ON TABLE "catalog"."brand_merge_runs" FROM "mondapac_app";
REVOKE ALL ON TABLE "catalog"."brand_merges" FROM "mondapac_app";
DROP TABLE "catalog"."brand_merge_moves";
DROP TABLE "catalog"."brand_merge_runs";
DROP TABLE "catalog"."brand_merges";
