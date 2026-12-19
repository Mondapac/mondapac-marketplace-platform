-- Reverses 20261219120000_catalog_brand_text (docs/design/data/catalog.md 8.3).
-- Development and CI only: the ignored brand names are lost; the brand text stays inside each
-- published revision, so nothing else is.
REVOKE SELECT, INSERT, DELETE ON TABLE "catalog"."ignored_brand_names" FROM "mondapac_app";
REVOKE UPDATE ("brand_text", "brand_text_key") ON TABLE "catalog"."products" FROM "mondapac_app";
DROP TABLE "catalog"."ignored_brand_names";
DROP INDEX "catalog"."products_market_id_brand_text_key_idx";
ALTER TABLE "catalog"."products" DROP CONSTRAINT "products_brand_text_check";
ALTER TABLE "catalog"."products" DROP COLUMN "brand_text_key", DROP COLUMN "brand_text";
