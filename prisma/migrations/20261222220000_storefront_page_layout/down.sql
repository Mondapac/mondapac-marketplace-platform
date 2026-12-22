-- Reverses 20261222220000_storefront_page_layout. Sections and columns are lost: every page is
-- drawn as one column of its modules again, in the order `placements` already holds.
REVOKE UPDATE ("layout", "layout_revision") ON TABLE "storefront"."page_versions" FROM "mondapac_app";
ALTER TABLE "storefront"."page_versions" DROP CONSTRAINT "page_versions_layout_revision_check";
ALTER TABLE "storefront"."page_versions" DROP CONSTRAINT "page_versions_layout_check";
ALTER TABLE "storefront"."page_versions" DROP COLUMN "layout_revision";
ALTER TABLE "storefront"."page_versions" DROP COLUMN "layout";
