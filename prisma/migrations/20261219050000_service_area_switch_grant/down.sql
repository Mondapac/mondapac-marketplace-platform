-- Reverses 20261219050000_service_area_switch_grant: the application role reads and seeds again only.
REVOKE UPDATE ("seller_onboarding_enabled", "delivery_enabled", "version", "updated_at",
  "updated_by_account_id") ON TABLE "platform"."service_areas" FROM "mondapac_app";
DROP INDEX IF EXISTS "sellers"."seller_files_market_id_service_area_code_idx";
