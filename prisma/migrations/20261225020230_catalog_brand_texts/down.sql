-- Reverses 20261225020230_catalog_brand_texts (docs/design/data/catalog.md 8.3).
-- Development and CI only: the translations, search texts and focus points are lost.
REVOKE ALL ON TABLE "catalog"."brand_texts" FROM "mondapac_app";
DROP TABLE "catalog"."brand_texts";
ALTER TABLE "catalog"."brands"
  DROP COLUMN "header_focus_x",
  DROP COLUMN "header_focus_y",
  DROP COLUMN "seo_description",
  DROP COLUMN "seo_noindex",
  DROP COLUMN "seo_title",
  DROP COLUMN "summary_changed_at",
  DROP COLUMN "summary_locale";
