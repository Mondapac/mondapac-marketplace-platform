-- Reverts 20261225188520_sellers_purge_abandoned_applications. Lost: which sellers were purged. What
-- was purged does not come back; until identity has erased the access of every purged seller
-- (sellers.purged_applications.access_erased_at) the backfill could make a new, empty file for one.
-- Each DROP TRIGGER and DROP INDEX takes ACCESS EXCLUSIVE on its table (about 24, sellers.seller_files and
-- catalog.offers among them), held to the end: run it at a quiet time.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE DELETE ON TABLE "legal"."seller_acceptances" FROM "mondapac_app";
REVOKE DELETE ON TABLE
  "pricing"."price_series",
  "pricing"."regular_price_records",
  "pricing"."first_price_checks"
  FROM "mondapac_app";
REVOKE DELETE ON TABLE
  "sellers"."admin_flags",
  "sellers"."business_file_revisions",
  "sellers"."buying_gate_states",
  "sellers"."register_check_log",
  "sellers"."register_checks",
  "sellers"."seller_activity_change_requests",
  "sellers"."seller_activity_requests",
  "sellers"."seller_admin_settings",
  "sellers"."seller_business_activity_changes",
  "sellers"."seller_cultures",
  "sellers"."seller_files",
  "sellers"."seller_order_alerts",
  "sellers"."seller_tax_profiles",
  "sellers"."store_hours",
  "sellers"."store_profile_revisions",
  "sellers"."store_profiles",
  "sellers"."store_status_periods",
  "sellers"."tax_registration_standings"
  FROM "mondapac_app";

DROP TRIGGER "seller_acceptances_never_after_purge" ON "legal"."seller_acceptances";
DROP FUNCTION "legal"."seller_acceptances_never_after_purge"();
DROP TRIGGER "seller_acceptances_delete_only_when_purged" ON "legal"."seller_acceptances";
DROP FUNCTION "legal"."seller_acceptances_guard_delete"();
DROP TABLE "legal"."purged_sellers";

DROP INDEX "catalog"."offers_market_id_seller_id_idx";
DROP INDEX "pricing"."price_series_market_id_seller_id_idx";
DROP INDEX "pricing"."cost_series_market_id_seller_id_idx";
DROP INDEX "pricing"."first_price_checks_market_id_seller_id_idx";
DROP INDEX "sellers"."admin_flags_market_id_seller_id_idx";

DROP TRIGGER "price_series_never_after_purge" ON "pricing"."price_series";
DROP FUNCTION "pricing"."price_series_never_after_purge"();
DROP TRIGGER "price_series_delete_only_when_purged" ON "pricing"."price_series";
DROP TRIGGER "first_price_checks_no_delete" ON "pricing"."first_price_checks";
CREATE TRIGGER "first_price_checks_no_delete" BEFORE DELETE ON "pricing"."first_price_checks"
  FOR EACH ROW EXECUTE FUNCTION "pricing"."reject_mutation"();
DROP TRIGGER "regular_price_records_no_delete" ON "pricing"."regular_price_records";
CREATE TRIGGER "regular_price_records_no_delete" BEFORE DELETE ON "pricing"."regular_price_records"
  FOR EACH ROW EXECUTE FUNCTION "pricing"."reject_mutation"();
DROP FUNCTION "pricing"."price_series_guard_delete"();
DROP FUNCTION "pricing"."first_price_checks_guard_delete"();
DROP FUNCTION "pricing"."regular_price_records_guard_delete"();
DROP TABLE "pricing"."purged_sellers";
DROP FUNCTION "pricing"."purged_sellers_guard"();

DROP TRIGGER "admin_flags_delete_only_when_purged" ON "sellers"."admin_flags";
DROP TRIGGER "business_file_revisions_delete_only_when_purged" ON "sellers"."business_file_revisions";
DROP TRIGGER "buying_gate_states_delete_only_when_purged" ON "sellers"."buying_gate_states";
DROP TRIGGER "register_check_log_delete_only_when_purged" ON "sellers"."register_check_log";
DROP TRIGGER "register_checks_delete_only_when_purged" ON "sellers"."register_checks";
DROP TRIGGER "seller_activity_change_requests_delete_only_when_purged" ON "sellers"."seller_activity_change_requests";
DROP TRIGGER "seller_activity_requests_delete_only_when_purged" ON "sellers"."seller_activity_requests";
DROP TRIGGER "seller_admin_settings_delete_only_when_purged" ON "sellers"."seller_admin_settings";
DROP TRIGGER "seller_business_activity_changes_delete_only_when_purged" ON "sellers"."seller_business_activity_changes";
DROP TRIGGER "seller_cultures_delete_only_when_purged" ON "sellers"."seller_cultures";
DROP TRIGGER "seller_files_delete_only_when_purged" ON "sellers"."seller_files";
DROP TRIGGER "seller_order_alerts_delete_only_when_purged" ON "sellers"."seller_order_alerts";
DROP TRIGGER "seller_tax_profiles_delete_only_when_purged" ON "sellers"."seller_tax_profiles";
DROP TRIGGER "store_hours_delete_only_when_purged" ON "sellers"."store_hours";
DROP TRIGGER "store_profile_revisions_delete_only_when_purged" ON "sellers"."store_profile_revisions";
DROP TRIGGER "store_profiles_delete_only_when_purged" ON "sellers"."store_profiles";
DROP TRIGGER "store_status_periods_delete_only_when_purged" ON "sellers"."store_status_periods";
DROP TRIGGER "tax_registration_standings_delete_only_when_purged" ON "sellers"."tax_registration_standings";
DROP TRIGGER "seller_files_never_after_purge" ON "sellers"."seller_files";
DROP FUNCTION "sellers"."seller_files_never_after_purge"();
DROP FUNCTION "sellers"."delete_only_when_purged"();
DROP TABLE "sellers"."purged_applications";
DROP FUNCTION "sellers"."purged_applications_guard"();
