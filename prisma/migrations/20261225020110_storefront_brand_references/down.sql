-- Reverses 20261225020110_storefront_brand_references.
-- A rollback of the release does NOT need this: the release before ignores the tables. What the
-- content names stays as the merges left it; without the rows an Undo no longer returns it.
SET lock_timeout = '5s';
REVOKE ALL ON TABLE "storefront"."brand_reference_places" FROM "mondapac_app";
REVOKE ALL ON TABLE "storefront"."brand_reference_merges" FROM "mondapac_app";
DROP TABLE "storefront"."brand_reference_places";
DROP TABLE "storefront"."brand_reference_merges";
