-- Reverses 20261219233000_catalog_category_exceptions (business activities v2 phase 4).
-- Development and CI only: the per-seller category exceptions are lost, so those sellers' scope
-- falls back to their business activities.
REVOKE SELECT, INSERT, DELETE ON TABLE "catalog"."category_exceptions" FROM "mondapac_app";
DROP TABLE "catalog"."category_exceptions";
