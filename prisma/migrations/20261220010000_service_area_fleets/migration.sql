-- Admin-managed Service areas, phase 5 (ADR-0060; design admin/service-areas-editor v2, card Q4,
-- owner «ساخت» 18 Dec 2026): the fleets that serve each area are chosen on the area page. Only the
-- fleets' area lists move here; every other fleet setting (on/off, contract, limits, credentials)
-- stays in config/markets/<MARKET>.json.
-- 1. `service_area_fleets`: one row per area and fleet that serves it. An edit replaces the rows
--    of one area (DELETE, INSERT); an archive deletes them. Never updated.
-- 2. `service_area_fleet_seeds`: one row per Market whose fleet lists were seeded from
--    configuration, so the seed runs once even when an admin later clears every fleet of an area.
-- 3. `service_area_history.change` may now be `fleets` (an edit that changed only the fleets).
SET lock_timeout = '5s';

-- 1. Fleets per area.
CREATE TABLE "platform"."service_area_fleets" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "area_code" VARCHAR(64) NOT NULL,
    "fleet_code" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID,

    CONSTRAINT "service_area_fleets_pkey" PRIMARY KEY ("market_id","area_code","fleet_code")
);

ALTER TABLE "platform"."service_area_fleets"
  ADD CONSTRAINT "service_area_fleets_area_fkey" FOREIGN KEY ("market_id", "area_code")
    REFERENCES "platform"."service_areas" ("market_id", "code") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "service_area_fleets_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_area_fleets_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "service_area_fleets_fleet_code_check" CHECK ("fleet_code" ~ '^[a-z][a-z0-9_]{0,31}$');

CREATE TRIGGER "service_area_fleets_no_update" BEFORE UPDATE ON "platform"."service_area_fleets"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();
CREATE TRIGGER "service_area_fleets_no_truncate" BEFORE TRUNCATE ON "platform"."service_area_fleets"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();

GRANT SELECT, INSERT, DELETE ON TABLE "platform"."service_area_fleets" TO "mondapac_app";

-- 2. One seed per Market.
CREATE TABLE "platform"."service_area_fleet_seeds" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seeded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "service_area_fleet_seeds_pkey" PRIMARY KEY ("market_id","tenant_id")
);

ALTER TABLE "platform"."service_area_fleet_seeds"
  ADD CONSTRAINT "service_area_fleet_seeds_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_area_fleet_seeds_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

CREATE TRIGGER "service_area_fleet_seeds_no_update_delete" BEFORE UPDATE OR DELETE ON "platform"."service_area_fleet_seeds"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();
CREATE TRIGGER "service_area_fleet_seeds_no_truncate" BEFORE TRUNCATE ON "platform"."service_area_fleet_seeds"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();

GRANT SELECT, INSERT ON TABLE "platform"."service_area_fleet_seeds" TO "mondapac_app";

-- 3. A history row of a fleets-only edit.
ALTER TABLE "platform"."service_area_history"
  DROP CONSTRAINT "service_area_history_change_check",
  ADD CONSTRAINT "service_area_history_change_check" CHECK (
    "change" IN ('seeded', 'created', 'switched', 'postcodes', 'names', 'region', 'fleets', 'archived'))
  NOT VALID;
-- Checked apart, under a lock that keeps writes going (the rows already met the narrower list).
ALTER TABLE "platform"."service_area_history" VALIDATE CONSTRAINT "service_area_history_change_check";
