SET lock_timeout = '5s';

-- Reverses 20261204010000_storefront_popups: the grants first, then the tables. Every popup and
-- version is lost with it. The schema "storefront" stays (the pages and slides tables use it).
REVOKE SELECT, INSERT, UPDATE ("approved_by", "approved_at") ON TABLE "storefront"."popup_versions" FROM "mondapac_app";
REVOKE SELECT, INSERT, UPDATE ("internal_name", "state", "starts_at", "ends_at", "priority", "live_version_id", "draft_version_id", "submitted_version_id", "submitted_by", "updated_at", "updated_by", "row_version") ON TABLE "storefront"."popups" FROM "mondapac_app";

-- The version pointers of a popup and the versions' own key reference each other: the pointers go first.
ALTER TABLE "storefront"."popups"
  DROP CONSTRAINT "popups_market_id_id_live_version_id_fkey",
  DROP CONSTRAINT "popups_market_id_id_draft_version_id_fkey",
  DROP CONSTRAINT "popups_market_id_id_submitted_version_id_fkey";

DROP TABLE "storefront"."popup_versions";
DROP TABLE "storefront"."popups";
DROP FUNCTION "storefront"."popup_versions_reject_after_approval"();
