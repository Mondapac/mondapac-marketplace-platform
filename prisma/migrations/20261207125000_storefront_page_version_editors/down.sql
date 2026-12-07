-- Reverses 20261207125000_storefront_page_version_editors. The list of draft editors is lost:
-- a legal page could then be published by the admin who changed it.
REVOKE UPDATE ("edited_by") ON TABLE "storefront"."page_versions" FROM "mondapac_app";
ALTER TABLE "storefront"."page_versions" DROP CONSTRAINT "page_versions_edited_by_check";
ALTER TABLE "storefront"."page_versions" DROP COLUMN "edited_by";
