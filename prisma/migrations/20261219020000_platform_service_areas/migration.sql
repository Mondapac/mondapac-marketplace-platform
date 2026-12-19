-- Admin-managed Service areas, phase 1 (ADR-0060; design admin/service-areas-editor v2, owner
-- «ساخت» 18 Dec 2026): the store of a Market's ServiceAreas in the platform schema.
-- 1. `service_areas`: code, names, region, the two switches, version; archived, never deleted.
-- 2. `service_area_postcodes`: one row per postcode entry, an interval (length, low, high) or an
--    exact postcode; no postcode in two areas of a Market (GiST exclusion, unique index).
-- 3. `service_area_outlines`: the storefront map's outline, apart from the area.
-- 4. `service_area_history`: one insert-only row per change.
-- The rows are seeded once per Market by the application (job `sellers.seed-service-areas`), not
-- here: the database does not know config/service-areas/. Phase 1 only reads and seeds, so the
-- application role gets SELECT and INSERT; phase 2 adds the column UPDATE grant of the switches and
-- phase 3 the postcode-entry DELETE (ADR-0060 decision 3).
SET lock_timeout = '5s';

-- Shared by the four tables: a mutation the store never makes.
CREATE FUNCTION "platform"."service_areas_reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'platform.%: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

-- 1. Areas.
CREATE TABLE "platform"."service_areas" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "names" JSONB NOT NULL,
    "region" VARCHAR(8),
    "seller_onboarding_enabled" BOOLEAN NOT NULL,
    "delivery_enabled" BOOLEAN NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "archived_by_account_id" UUID,

    CONSTRAINT "service_areas_pkey" PRIMARY KEY ("market_id","code")
);

ALTER TABLE "platform"."service_areas"
  ADD CONSTRAINT "service_areas_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_areas_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "service_areas_code_check" CHECK ("code" ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  ADD CONSTRAINT "service_areas_names_check" CHECK (COALESCE(
    jsonb_typeof("names") = 'object' AND jsonb_typeof("names" -> 'en') = 'string'
    AND pg_column_size("names") <= 4096, false)),
  ADD CONSTRAINT "service_areas_region_check" CHECK ("region" IS NULL OR "region" ~ '^[A-Za-z0-9]{1,8}$'),
  ADD CONSTRAINT "service_areas_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "service_areas_updated_check" CHECK ("updated_at" >= "created_at"),
  ADD CONSTRAINT "service_areas_archived_check" CHECK (
    ("archived_at" IS NULL) = ("archived_by_account_id" IS NULL)
    AND ("archived_at" IS NULL OR NOT ("seller_onboarding_enabled" OR "delivery_enabled")));

-- The code never changes (sellers, promotions and fleets store it) and the version only grows.
CREATE FUNCTION "platform"."service_areas_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."market_id" <> OLD."market_id" OR NEW."tenant_id" <> OLD."tenant_id"
     OR NEW."code" <> OLD."code" THEN
    RAISE EXCEPTION 'platform.service_areas: the code of an area never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."version" <= OLD."version" THEN
    RAISE EXCEPTION 'platform.service_areas: the version only grows'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."archived_at" IS NOT NULL AND NEW."archived_at" IS NULL THEN
    RAISE EXCEPTION 'platform.service_areas: an archived area stays archived'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "service_areas_guard_update" BEFORE UPDATE ON "platform"."service_areas"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_areas_guard_update"();
CREATE TRIGGER "service_areas_no_delete" BEFORE DELETE ON "platform"."service_areas"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();
CREATE TRIGGER "service_areas_no_truncate" BEFORE TRUNCATE ON "platform"."service_areas"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();

GRANT SELECT, INSERT ON TABLE "platform"."service_areas" TO "mondapac_app";

-- 2. Postcode entries.
CREATE TABLE "platform"."service_area_postcodes" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "area_code" VARCHAR(64) NOT NULL,
    "position" SMALLINT NOT NULL,
    "length" SMALLINT,
    "low" BIGINT,
    "high" BIGINT,
    "exact" VARCHAR(10),

    CONSTRAINT "service_area_postcodes_pkey" PRIMARY KEY ("market_id","id")
);

CREATE INDEX "service_area_postcodes_market_id_area_code_idx"
  ON "platform"."service_area_postcodes" ("market_id", "area_code");

ALTER TABLE "platform"."service_area_postcodes"
  ADD CONSTRAINT "service_area_postcodes_area_fkey" FOREIGN KEY ("market_id", "area_code")
    REFERENCES "platform"."service_areas" ("market_id", "code") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "service_area_postcodes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_area_postcodes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "service_area_postcodes_position_check" CHECK ("position" BETWEEN 0 AND 9999),
  -- Exactly one form: an interval whose ends fit its length, low to high, or an exact postcode
  -- that is not all digits (an all-digit postcode is the interval [n, n]).
  ADD CONSTRAINT "service_area_postcodes_entry_check" CHECK (
    ("exact" IS NULL
      AND "length" BETWEEN 1 AND 10
      AND "low" >= 0 AND "low" <= "high"
      AND "high" < power(10::numeric, "length"))
    OR ("exact" IS NOT NULL AND "length" IS NULL AND "low" IS NULL AND "high" IS NULL
      AND "exact" ~ '^[A-Z0-9]{1,10}$' AND "exact" ~ '[A-Z]')),
  -- No postcode in two areas of a Market (ADR-0060 decision 5): two intervals of the same length
  -- may not overlap; the length keeps "0800" apart from "800".
  ADD CONSTRAINT "service_area_postcodes_no_overlap_excl" EXCLUDE USING gist (
    "market_id" WITH =, "tenant_id" WITH =, "length" WITH =,
    int8range("low", "high", '[]') WITH &&) WHERE ("exact" IS NULL);

CREATE UNIQUE INDEX "service_area_postcodes_exact_key"
  ON "platform"."service_area_postcodes" ("market_id", "tenant_id", "exact") WHERE "exact" IS NOT NULL;

CREATE TRIGGER "service_area_postcodes_no_update" BEFORE UPDATE ON "platform"."service_area_postcodes"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();
CREATE TRIGGER "service_area_postcodes_no_truncate" BEFORE TRUNCATE ON "platform"."service_area_postcodes"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();

GRANT SELECT, INSERT ON TABLE "platform"."service_area_postcodes" TO "mondapac_app";

-- 3. Outlines.
CREATE TABLE "platform"."service_area_outlines" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "area_code" VARCHAR(64) NOT NULL,
    "boundary" JSONB NOT NULL,
    "postcodes" JSONB NOT NULL,
    "source" JSONB NOT NULL,
    "version" INTEGER NOT NULL,
    "built_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "service_area_outlines_pkey" PRIMARY KEY ("market_id","area_code")
);

ALTER TABLE "platform"."service_area_outlines"
  ADD CONSTRAINT "service_area_outlines_area_fkey" FOREIGN KEY ("market_id", "area_code")
    REFERENCES "platform"."service_areas" ("market_id", "code") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "service_area_outlines_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_area_outlines_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- 20 000 points of two numbers stay well under 2 MB of JSON text.
  ADD CONSTRAINT "service_area_outlines_boundary_check" CHECK (COALESCE(
    "boundary" ->> 'type' = 'MultiPolygon' AND jsonb_typeof("boundary" -> 'coordinates') = 'array'
    AND pg_column_size("boundary") <= 2097152, false)),
  ADD CONSTRAINT "service_area_outlines_postcodes_check" CHECK (
    CASE WHEN jsonb_typeof("postcodes") = 'array' THEN jsonb_array_length("postcodes") >= 1
         ELSE false END),
  ADD CONSTRAINT "service_area_outlines_source_check" CHECK (COALESCE(
    jsonb_typeof("source" -> 'name') = 'string' AND jsonb_typeof("source" -> 'licence') = 'string'
    AND jsonb_typeof("source" -> 'attribution') = 'string' AND pg_column_size("source") <= 2048,
    false)),
  ADD CONSTRAINT "service_area_outlines_version_check" CHECK ("version" >= 1);

CREATE TRIGGER "service_area_outlines_no_delete" BEFORE DELETE ON "platform"."service_area_outlines"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();
CREATE TRIGGER "service_area_outlines_no_truncate" BEFORE TRUNCATE ON "platform"."service_area_outlines"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();

GRANT SELECT, INSERT ON TABLE "platform"."service_area_outlines" TO "mondapac_app";

-- 4. History, insert-only (ADR-0009 V4).
CREATE TABLE "platform"."service_area_history" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "area_code" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL,
    "change" VARCHAR(16) NOT NULL,
    "before" JSONB,
    "after" JSONB NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID,
    "note" TEXT,

    CONSTRAINT "service_area_history_pkey" PRIMARY KEY ("market_id","id")
);

-- One history row per area version: two writers can never both record the same change.
CREATE UNIQUE INDEX "service_area_history_market_id_area_code_version_key"
  ON "platform"."service_area_history" ("market_id", "area_code", "version");

CREATE INDEX "service_area_history_market_id_area_code_changed_at_idx"
  ON "platform"."service_area_history" ("market_id", "area_code", "changed_at" DESC);

ALTER TABLE "platform"."service_area_history"
  ADD CONSTRAINT "service_area_history_area_fkey" FOREIGN KEY ("market_id", "area_code")
    REFERENCES "platform"."service_areas" ("market_id", "code") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "service_area_history_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "service_area_history_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "service_area_history_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "service_area_history_change_check" CHECK (
    "change" IN ('seeded', 'created', 'switched', 'postcodes', 'names', 'region', 'archived')),
  ADD CONSTRAINT "service_area_history_before_check" CHECK (
    ("before" IS NULL) = ("change" IN ('seeded', 'created'))),
  ADD CONSTRAINT "service_area_history_actor_check" CHECK (
    ("changed_by_account_id" IS NULL) = ("change" = 'seeded')),
  ADD CONSTRAINT "service_area_history_size_check" CHECK (
    pg_column_size("after") <= 16384 AND ("before" IS NULL OR pg_column_size("before") <= 16384)),
  ADD CONSTRAINT "service_area_history_note_check" CHECK (
    "note" IS NULL OR (char_length("note") BETWEEN 1 AND 500 AND "note" = btrim("note")));

CREATE TRIGGER "service_area_history_no_update_delete" BEFORE UPDATE OR DELETE ON "platform"."service_area_history"
  FOR EACH ROW EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();
CREATE TRIGGER "service_area_history_no_truncate" BEFORE TRUNCATE ON "platform"."service_area_history"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform"."service_areas_reject_mutation"();

GRANT SELECT, INSERT ON TABLE "platform"."service_area_history" TO "mondapac_app";
