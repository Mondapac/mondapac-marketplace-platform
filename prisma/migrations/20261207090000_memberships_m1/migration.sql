-- The memberships module, small M1 without payments (membership plan section 9 row M1; seller
-- assistant build phase M): what each seller plan of a Market gives per entitlement key, which plan
-- a seller is on, and the admin overrides that give one seller an entitlement until an end date.
-- The plans are a registry in code; no row means "the default plan" and "no entitlement".
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "memberships";

-- CreateTable
CREATE TABLE "memberships"."plan_entitlements" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "plan_code" VARCHAR(32) NOT NULL,
    "entitlement_key" VARCHAR(64) NOT NULL,
    "value" JSONB NOT NULL,
    "version" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "plan_entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships"."seller_plans" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "plan_code" VARCHAR(32) NOT NULL,
    "version" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by_account_id" UUID NOT NULL,

    CONSTRAINT "seller_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships"."overrides" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "entitlement_key" VARCHAR(64) NOT NULL,
    "value" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "granted_at" TIMESTAMPTZ(6) NOT NULL,
    "granted_by_account_id" UUID NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "ended_by_account_id" UUID,
    "version" INTEGER NOT NULL,

    CONSTRAINT "overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "plan_entitlements_market_id_plan_code_entitlement_key_key" ON "memberships"."plan_entitlements"("market_id", "plan_code", "entitlement_key");

-- CreateIndex
CREATE UNIQUE INDEX "seller_plans_market_id_seller_id_key" ON "memberships"."seller_plans"("market_id", "seller_id");

-- CreateIndex
CREATE INDEX "overrides_market_id_seller_id_entitlement_key_granted_at_idx" ON "memberships"."overrides"("market_id", "seller_id", "entitlement_key", "granted_at" DESC);


-- Hand-written: scope and value checks.
ALTER TABLE "memberships"."plan_entitlements"
  ADD CONSTRAINT "plan_entitlements_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "plan_entitlements_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "plan_entitlements_plan_code_check" CHECK ("plan_code" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "plan_entitlements_entitlement_key_check" CHECK ("entitlement_key" ~ '^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "plan_entitlements_value_check" CHECK (jsonb_typeof("value") = 'object' AND octet_length("value"::text) <= 4096),
  ADD CONSTRAINT "plan_entitlements_version_check" CHECK ("version" >= 1);

ALTER TABLE "memberships"."seller_plans"
  ADD CONSTRAINT "seller_plans_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_plans_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_plans_plan_code_check" CHECK ("plan_code" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_plans_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "seller_plans_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 500 AND "reason" = btrim("reason"));

ALTER TABLE "memberships"."overrides"
  ADD CONSTRAINT "overrides_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "overrides_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "overrides_entitlement_key_check" CHECK ("entitlement_key" ~ '^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "overrides_value_check" CHECK (jsonb_typeof("value") = 'object' AND octet_length("value"::text) <= 4096),
  ADD CONSTRAINT "overrides_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 500 AND "reason" = btrim("reason")),
  ADD CONSTRAINT "overrides_ends_at_check" CHECK ("ends_at" > "granted_at"),
  ADD CONSTRAINT "overrides_version_check" CHECK ("version" IN (1, 2)),
  -- Ended early: both the time and the admin, and the second version; open: neither.
  ADD CONSTRAINT "overrides_ended_check" CHECK (
    ("ended_at" IS NULL AND "ended_by_account_id" IS NULL AND "version" = 1)
    OR ("ended_at" IS NOT NULL AND "ended_by_account_id" IS NOT NULL AND "version" = 2
        AND "ended_at" >= "granted_at"));

-- Settings › Membership plans lists the Market's open overrides.
CREATE INDEX "overrides_market_id_ends_at_open_idx"
  ON "memberships"."overrides" ("market_id", "ends_at") WHERE "ended_at" IS NULL;

-- An override is ended once and never reopened; nothing else of it changes.
CREATE FUNCTION "memberships"."overrides_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."ended_at" IS NOT NULL THEN
    RAISE EXCEPTION 'memberships.overrides: an ended override never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "overrides_guard" BEFORE UPDATE ON "memberships"."overrides"
  FOR EACH ROW EXECUTE FUNCTION "memberships"."overrides_guard"();

-- Grants. A plan's entitlement and a seller's plan are added and changed (value or plan, version,
-- who and when), never deleted; an override is added and ended early, never deleted.
GRANT USAGE ON SCHEMA "memberships" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("value", "version", "updated_at", "updated_by_account_id")
  ON TABLE "memberships"."plan_entitlements" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("plan_code", "version", "reason", "changed_at", "changed_by_account_id")
  ON TABLE "memberships"."seller_plans" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("ended_at", "ended_by_account_id", "version")
  ON TABLE "memberships"."overrides" TO "mondapac_app";
