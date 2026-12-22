SET lock_timeout = '5s';

-- Reverses 20261222050000_storefront_showcases: the grants first, then the tables and their
-- trigger functions. Every showcase, version, item and placement row is lost with it; the pages'
-- `showcase` modules stay in their JSON and are dropped on read (the module is unknown then). The
-- schema "storefront" stays.
REVOKE SELECT, INSERT, DELETE ON TABLE "storefront"."showcase_placements" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "storefront"."showcase_version_items" FROM "mondapac_app";
REVOKE SELECT, INSERT, UPDATE ("layout", "source_kind", "config", "updated_at", "updated_by", "published_at", "published_by") ON TABLE "storefront"."showcase_versions" FROM "mondapac_app";
REVOKE SELECT, INSERT, UPDATE ("internal_name", "state", "starts_at", "ends_at", "live_version_id", "draft_version_id", "state_counter", "published_at", "updated_at", "updated_by", "row_version") ON TABLE "storefront"."showcases" FROM "mondapac_app";

DROP TABLE "storefront"."showcase_placements";
DROP TABLE "storefront"."showcase_version_items";

-- The version pointers of a showcase and the versions' own key reference each other: the pointers go first.
ALTER TABLE "storefront"."showcases"
  DROP CONSTRAINT "showcases_market_id_id_live_version_id_fkey",
  DROP CONSTRAINT "showcases_market_id_id_draft_version_id_fkey";

DROP TABLE "storefront"."showcase_versions";
DROP TABLE "storefront"."showcases";
DROP INDEX "storefront"."page_versions_market_id_page_id_id_key";
DROP FUNCTION "storefront"."showcase_placements_cap"();
DROP FUNCTION "storefront"."showcase_version_items_reject_after_publish"();
DROP FUNCTION "storefront"."showcase_versions_reject_after_publish"();
