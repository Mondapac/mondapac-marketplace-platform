-- Reverts 20261219120000_service_area_edit_grant: the phase 3 grants are taken back.
SET lock_timeout = '5s';

REVOKE UPDATE ("boundary", "postcodes", "source", "version", "built_at")
  ON TABLE "platform"."service_area_outlines" FROM "mondapac_app";

REVOKE DELETE ON TABLE "platform"."service_area_postcodes" FROM "mondapac_app";

REVOKE UPDATE ("names", "region", "archived_at", "archived_by_account_id")
  ON TABLE "platform"."service_areas" FROM "mondapac_app";
