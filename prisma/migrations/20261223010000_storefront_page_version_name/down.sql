-- Reverses 20261223010000_storefront_page_version_name. Version names are lost, and a discarded
-- draft (never shown, never restorable) is deleted before the old constraints return.
DELETE FROM "storefront"."showcase_placements" WHERE "page_version_id" IN (
  SELECT "id" FROM "storefront"."page_versions" WHERE "state" = 'discarded');
DELETE FROM "storefront"."page_versions" WHERE "state" = 'discarded';
ALTER TABLE "storefront"."page_versions"
  DROP CONSTRAINT "page_versions_published_check",
  DROP CONSTRAINT "page_versions_state_check";
ALTER TABLE "storefront"."page_versions"
  ADD CONSTRAINT "page_versions_state_check" CHECK ("state" IN ('draft', 'published', 'retired')),
  ADD CONSTRAINT "page_versions_published_check" CHECK (
    ("state" = 'draft' AND "published_at" IS NULL AND "published_by" IS NULL)
    OR ("state" <> 'draft' AND "published_at" IS NOT NULL AND "published_by" IS NOT NULL));
REVOKE UPDATE ("name") ON TABLE "storefront"."page_versions" FROM "mondapac_app";
ALTER TABLE "storefront"."page_versions" DROP CONSTRAINT "page_versions_name_check";
ALTER TABLE "storefront"."page_versions" DROP COLUMN "name";
