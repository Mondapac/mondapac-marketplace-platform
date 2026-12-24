-- The plan builder's tables (membership plan v5.2 section 17, build PR 0.1; ADR-0063): programs,
-- plans, plan versions and offers as data. Expand only: `plan_entitlements`, `seller_plans` and
-- `overrides` stay and are still written. No rows are made here: the Markets come from Market
-- configuration, so the worker job `memberships.seed-seller-plans` moves today's three seller plans
-- per hosted Market; until it ran, the module answers from the old tables.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "memberships"."programs" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "key" VARCHAR(32) NOT NULL,
    "name" TEXT NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "time_zone" VARCHAR(64) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID,

    CONSTRAINT "programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships"."plans" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "program_id" UUID NOT NULL,
    "key" VARCHAR(32) NOT NULL,
    "rank" INTEGER NOT NULL,
    "is_default" BOOLEAN NOT NULL,
    "retired_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships"."plan_versions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "plan_id" UUID NOT NULL,
    "number" INTEGER,
    "state" VARCHAR(16) NOT NULL,
    "revision" INTEGER NOT NULL,
    "based_on_number" INTEGER,
    "presentation" JSONB NOT NULL,
    "audience" JSONB NOT NULL,
    "entry_conditions" JSONB NOT NULL,
    "stay_conditions" JSONB NOT NULL,
    "benefits" JSONB NOT NULL,
    "life_cycle" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID,
    "published_at" TIMESTAMPTZ(6),
    "published_by_account_id" UUID,
    "reason" TEXT,

    CONSTRAINT "plan_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships"."plan_offers" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "plan_version_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "price_minor" BIGINT,
    "currency" CHAR(3),
    "months" SMALLINT NOT NULL,
    "trial_days" SMALLINT NOT NULL,
    "capacity" INTEGER,

    CONSTRAINT "plan_offers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "programs_market_id_id_key" ON "memberships"."programs"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "programs_market_id_key_key" ON "memberships"."programs"("market_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "plans_market_id_id_key" ON "memberships"."plans"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "plans_market_id_program_id_key_key" ON "memberships"."plans"("market_id", "program_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "plans_market_id_program_id_rank_key" ON "memberships"."plans"("market_id", "program_id", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "plan_versions_market_id_id_key" ON "memberships"."plan_versions"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "plan_versions_market_id_plan_id_number_key" ON "memberships"."plan_versions"("market_id", "plan_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "plan_offers_market_id_plan_version_id_position_key" ON "memberships"."plan_offers"("market_id", "plan_version_id", "position");

-- AddForeignKey
ALTER TABLE "memberships"."plans" ADD CONSTRAINT "plans_market_id_program_id_fkey" FOREIGN KEY ("market_id", "program_id") REFERENCES "memberships"."programs"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."plan_versions" ADD CONSTRAINT "plan_versions_market_id_plan_id_fkey" FOREIGN KEY ("market_id", "plan_id") REFERENCES "memberships"."plans"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."plan_offers" ADD CONSTRAINT "plan_offers_market_id_plan_version_id_fkey" FOREIGN KEY ("market_id", "plan_version_id") REFERENCES "memberships"."plan_versions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: scope and value checks.
ALTER TABLE "memberships"."programs"
  ADD CONSTRAINT "programs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "programs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "programs_key_check" CHECK ("key" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "programs_name_check" CHECK (char_length("name") BETWEEN 1 AND 80 AND "name" = btrim("name")),
  ADD CONSTRAINT "programs_audience_check" CHECK ("audience" IN ('buyer', 'seller')),
  ADD CONSTRAINT "programs_time_zone_check" CHECK ("time_zone" ~ '^[A-Za-z][A-Za-z0-9_+/-]{0,63}$'),
  ADD CONSTRAINT "programs_status_check" CHECK ("status" IN ('off', 'on', 'retired')),
  ADD CONSTRAINT "programs_version_check" CHECK ("version" >= 1);

ALTER TABLE "memberships"."plans"
  ADD CONSTRAINT "plans_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "plans_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "plans_key_check" CHECK ("key" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "plans_rank_check" CHECK ("rank" BETWEEN 1 AND 1000),
  ADD CONSTRAINT "plans_version_check" CHECK ("version" >= 1);

ALTER TABLE "memberships"."plan_versions"
  ADD CONSTRAINT "plan_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "plan_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- A draft has no number and no publish facts; a published version has both. Who is null for the seed.
  ADD CONSTRAINT "plan_versions_state_check" CHECK (
    ("state" = 'draft' AND "number" IS NULL AND "published_at" IS NULL
      AND "published_by_account_id" IS NULL AND "reason" IS NULL)
    OR ("state" = 'published' AND "number" IS NOT NULL AND "number" >= 1 AND "published_at" IS NOT NULL)),
  ADD CONSTRAINT "plan_versions_revision_check" CHECK ("revision" >= 1),
  ADD CONSTRAINT "plan_versions_based_on_number_check" CHECK ("based_on_number" >= 1),
  ADD CONSTRAINT "plan_versions_presentation_check" CHECK (jsonb_typeof("presentation") = 'object' AND octet_length("presentation"::text) <= 32768),
  ADD CONSTRAINT "plan_versions_audience_check" CHECK (jsonb_typeof("audience") = 'object' AND octet_length("audience"::text) <= 16384),
  ADD CONSTRAINT "plan_versions_entry_conditions_check" CHECK (jsonb_typeof("entry_conditions") = 'object' AND octet_length("entry_conditions"::text) <= 16384),
  ADD CONSTRAINT "plan_versions_stay_conditions_check" CHECK (jsonb_typeof("stay_conditions") = 'object' AND octet_length("stay_conditions"::text) <= 16384),
  ADD CONSTRAINT "plan_versions_benefits_check" CHECK (jsonb_typeof("benefits") = 'array' AND octet_length("benefits"::text) <= 32768),
  ADD CONSTRAINT "plan_versions_life_cycle_check" CHECK (jsonb_typeof("life_cycle") = 'object' AND octet_length("life_cycle"::text) <= 4096),
  ADD CONSTRAINT "plan_versions_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 500 AND "reason" = btrim("reason"));

ALTER TABLE "memberships"."plan_offers"
  ADD CONSTRAINT "plan_offers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "plan_offers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "plan_offers_position_check" CHECK ("position" BETWEEN 1 AND 10),
  ADD CONSTRAINT "plan_offers_kind_check" CHECK ("kind" IN ('pass', 'fee', 'invite')),
  -- What is bought has a price in a currency; an invite has neither.
  ADD CONSTRAINT "plan_offers_price_check" CHECK (
    ("kind" = 'invite' AND "price_minor" IS NULL AND "currency" IS NULL)
    OR ("kind" <> 'invite' AND "price_minor" IS NOT NULL AND "price_minor" >= 1
        AND "currency" IS NOT NULL AND "currency" ~ '^[A-Z]{3}$')),
  ADD CONSTRAINT "plan_offers_months_check" CHECK ("months" BETWEEN 1 AND 60),
  ADD CONSTRAINT "plan_offers_trial_days_check" CHECK ("trial_days" BETWEEN 0 AND 365),
  ADD CONSTRAINT "plan_offers_capacity_check" CHECK ("capacity" >= 1);

-- One live default plan per program, and one draft per plan.
CREATE UNIQUE INDEX "plans_one_live_default_idx"
  ON "memberships"."plans" ("market_id", "program_id") WHERE "is_default" AND "retired_at" IS NULL;
CREATE UNIQUE INDEX "plan_versions_one_draft_idx"
  ON "memberships"."plan_versions" ("market_id", "plan_id") WHERE "state" = 'draft';

-- A published version is what members hold: it never changes and is never removed.
CREATE FUNCTION "memberships"."plan_versions_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'memberships.plan_versions: never truncated' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."state" = 'published' THEN
    RAISE EXCEPTION 'memberships.plan_versions: a published version never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "plan_versions_guard" BEFORE UPDATE OR DELETE ON "memberships"."plan_versions"
  FOR EACH ROW EXECUTE FUNCTION "memberships"."plan_versions_guard"();
CREATE TRIGGER "plan_versions_no_truncate" BEFORE TRUNCATE ON "memberships"."plan_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "memberships"."plan_versions_guard"();

-- The offers of a published version are fixed with it. The version row is locked, so an offer
-- cannot slip in while its version is being published.
CREATE FUNCTION "memberships"."plan_offers_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE parent_state text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'memberships.plan_offers: never truncated' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP <> 'INSERT' THEN
    SELECT v."state" INTO parent_state FROM "memberships"."plan_versions" v
     WHERE v."market_id" = OLD."market_id" AND v."id" = OLD."plan_version_id" FOR SHARE;
    IF parent_state = 'published' THEN
      RAISE EXCEPTION 'memberships.plan_offers: the offers of a published version never change'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT v."state" INTO parent_state FROM "memberships"."plan_versions" v
   WHERE v."market_id" = NEW."market_id" AND v."id" = NEW."plan_version_id" FOR SHARE;
  IF parent_state = 'published' THEN
    RAISE EXCEPTION 'memberships.plan_offers: the offers of a published version never change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "plan_offers_guard" BEFORE INSERT OR UPDATE OR DELETE ON "memberships"."plan_offers"
  FOR EACH ROW EXECUTE FUNCTION "memberships"."plan_offers_guard"();
CREATE TRIGGER "plan_offers_no_truncate" BEFORE TRUNCATE ON "memberships"."plan_offers"
  FOR EACH STATEMENT EXECUTE FUNCTION "memberships"."plan_offers_guard"();

-- Grants: only what this build writes. A program is added; a plan's `version` is its publish lock;
-- a draft's content is saved in place; a draft's offers are replaced. Publishing a draft, turning a
-- program on or off and retiring a plan come with their own grants (build PR 0.4).
GRANT SELECT, INSERT ON TABLE "memberships"."programs" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("version") ON TABLE "memberships"."plans" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("revision", "presentation", "audience", "entry_conditions",
    "stay_conditions", "benefits", "life_cycle", "updated_at", "updated_by_account_id")
  ON TABLE "memberships"."plan_versions" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "memberships"."plan_offers" TO "mondapac_app";
