-- Admin-managed Service areas, phase 3 (ADR-0060 decisions 3, 5 and 6; design
-- admin/service-areas-editor v2, owner «ساخت» 18 Dec 2026): an admin adds an area, edits its
-- English name, region and postcodes, and archives it.
-- 1. `service_areas`: the application role may now also update the names, the region and the
--    archive columns. `code`, `market_id`, `tenant_id`, `created_*` stay out of every grant; the
--    guard trigger still refuses a code change, a version that does not grow and an un-archive.
-- 2. `service_area_postcodes`: DELETE of the current entries (an edit replaces them, an archive
--    frees them; the history row keeps both lists). Still no UPDATE (trigger) and no TRUNCATE.
-- 3. `service_area_outlines`: the outline is rebuilt from the bundled postal-area file when the
--    postcodes change, so its shape, postcode list, source, version and build time may be updated.
--    Still no DELETE (trigger).
SET lock_timeout = '5s';

GRANT UPDATE ("names", "region", "archived_at", "archived_by_account_id")
  ON TABLE "platform"."service_areas" TO "mondapac_app";

GRANT DELETE ON TABLE "platform"."service_area_postcodes" TO "mondapac_app";

GRANT UPDATE ("boundary", "postcodes", "source", "version", "built_at")
  ON TABLE "platform"."service_area_outlines" TO "mondapac_app";
