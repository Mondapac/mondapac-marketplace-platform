-- Reverses 20261225020120_catalog_brand_archived_aliases (docs/design/data/catalog.md 8.3).
-- Development and CI only: the spellings go back to their archived brands; one that another brand
-- took since stays with that brand and is lost for the archived one.
INSERT INTO "catalog"."brand_aliases" ("id", "brand_id", "alias", "created_at")
SELECT "id", "brand_id", "alias", "created_at" FROM "catalog"."brand_archived_aliases"
ORDER BY "archived_at", "id"
ON CONFLICT DO NOTHING;
REVOKE ALL ON TABLE "catalog"."brand_archived_aliases" FROM "mondapac_app";
DROP TABLE "catalog"."brand_archived_aliases";
