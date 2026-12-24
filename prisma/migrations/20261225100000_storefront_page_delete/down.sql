-- Reverses 20261225100000_storefront_page_delete: the application can no longer delete a page. Pages
-- deleted meanwhile stay deleted.
SET lock_timeout = '5s';

REVOKE DELETE ON TABLE "storefront"."page_schedules" FROM "mondapac_app";
REVOKE DELETE ON TABLE "storefront"."page_previews" FROM "mondapac_app";
REVOKE DELETE ON TABLE "storefront"."page_versions" FROM "mondapac_app";
REVOKE DELETE ON TABLE "storefront"."pages" FROM "mondapac_app";

DROP TRIGGER "page_schedules_keep_active" ON "storefront"."page_schedules";
DROP TRIGGER "page_versions_keep_published" ON "storefront"."page_versions";
DROP TRIGGER "pages_keep_system" ON "storefront"."pages";

DROP FUNCTION "storefront"."page_rows_reject_delete"();
