-- Publishing plans (membership plan v5.2 section 13, build PR 0.4; ADR-0063): a draft becomes a
-- published version, now or at a set time with an optional return, and a program is turned on or off.
-- Expand only: a release that does not know the new states reads `draft` and `published` as before.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "memberships"."plan_versions" ADD COLUMN     "applies_to_members" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "memberships"."plan_schedules" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "plan_id" UUID NOT NULL,
    "plan_version_id" UUID NOT NULL,
    "base_number" INTEGER,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6),
    "reason" TEXT NOT NULL,
    "applies_to_members" BOOLEAN NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "outcome" VARCHAR(32),
    "published_number" INTEGER,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID,

    CONSTRAINT "plan_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "plan_schedules_market_id_plan_id_idx" ON "memberships"."plan_schedules"("market_id", "plan_id");

-- CreateIndex
CREATE INDEX "member_sources_market_id_plan_id_idx" ON "memberships"."member_sources"("market_id", "plan_id");

-- CreateIndex
CREATE INDEX "members_market_id_plan_id_idx" ON "memberships"."members"("market_id", "plan_id");

-- AddForeignKey
ALTER TABLE "memberships"."plan_schedules" ADD CONSTRAINT "plan_schedules_market_id_plan_id_fkey" FOREIGN KEY ("market_id", "plan_id") REFERENCES "memberships"."plans"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."plan_schedules" ADD CONSTRAINT "plan_schedules_market_id_plan_version_id_fkey" FOREIGN KEY ("market_id", "plan_version_id") REFERENCES "memberships"."plan_versions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: a version may also wait for its start (`scheduled`) or have been set aside after a
-- schedule that did not go live (`discarded`). Neither has a number or publish facts.
ALTER TABLE "memberships"."plan_versions"
  DROP CONSTRAINT "plan_versions_state_check",
  ADD CONSTRAINT "plan_versions_state_check" CHECK (
    ("state" IN ('draft', 'scheduled', 'discarded') AND "number" IS NULL AND "published_at" IS NULL
      AND "published_by_account_id" IS NULL AND "reason" IS NULL AND NOT "applies_to_members")
    OR ("state" = 'published' AND "number" IS NOT NULL AND "number" >= 1 AND "published_at" IS NOT NULL));

ALTER TABLE "memberships"."plan_schedules"
  ADD CONSTRAINT "plan_schedules_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "plan_schedules_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "plan_schedules_base_number_check" CHECK ("base_number" >= 1),
  ADD CONSTRAINT "plan_schedules_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 500 AND "reason" = btrim("reason")),
  -- A return needs a version to go back to, and never drags along what members hold.
  ADD CONSTRAINT "plan_schedules_ends_at_check" CHECK (
    "ends_at" IS NULL OR ("ends_at" > "starts_at" AND "base_number" IS NOT NULL AND NOT "applies_to_members")),
  ADD CONSTRAINT "plan_schedules_state_check" CHECK (
    ("state" = 'scheduled' AND "outcome" IS NULL AND "published_number" IS NULL)
    OR ("state" = 'live' AND "outcome" IS NULL AND "published_number" >= 1 AND "published_number" IS NOT NULL
        AND "ends_at" IS NOT NULL)
    OR ("state" = 'closed' AND "outcome" IS NOT NULL AND (
        ("outcome" IN ('cancelled', 'return-time-passed', 'superseded', 'refused') AND "published_number" IS NULL)
        OR ("outcome" IN ('published', 'returned', 'return-skipped') AND "published_number" IS NOT NULL
            AND "published_number" >= 1)))),
  ADD CONSTRAINT "plan_schedules_version_check" CHECK ("version" >= 1);

-- One open schedule per plan; also what the worker looks through every minute.
CREATE UNIQUE INDEX "plan_schedules_one_open_idx"
  ON "memberships"."plan_schedules" ("market_id", "plan_id") WHERE "state" <> 'closed';

-- A published version never changes. A scheduled one keeps the content the admin approved: it is
-- only published, given back as a draft or set aside. A discarded one never changes.
CREATE OR REPLACE FUNCTION "memberships"."plan_versions_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'memberships.plan_versions: never truncated' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."state" IN ('published', 'discarded') THEN
    RAISE EXCEPTION 'memberships.plan_versions: a % version never changes', OLD."state"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF OLD."state" = 'scheduled' AND (
       NEW."state" = 'scheduled'
       OR (NEW."presentation", NEW."audience", NEW."entry_conditions", NEW."stay_conditions",
           NEW."benefits", NEW."life_cycle")
          IS DISTINCT FROM
          (OLD."presentation", OLD."audience", OLD."entry_conditions", OLD."stay_conditions",
           OLD."benefits", OLD."life_cycle")) THEN
    RAISE EXCEPTION 'memberships.plan_versions: a scheduled version keeps its content'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

-- The offers follow their version: fixed once it is published or set aside. To a scheduled version
-- offers may only be added (the worker writes the version a schedule returns to in one unit).
CREATE OR REPLACE FUNCTION "memberships"."plan_offers_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE parent_state text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'memberships.plan_offers: never truncated' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP <> 'INSERT' THEN
    SELECT v."state" INTO parent_state FROM "memberships"."plan_versions" v
     WHERE v."market_id" = OLD."market_id" AND v."id" = OLD."plan_version_id" FOR SHARE;
    IF parent_state <> 'draft' THEN
      RAISE EXCEPTION 'memberships.plan_offers: the offers of a % version never change', parent_state
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT v."state" INTO parent_state FROM "memberships"."plan_versions" v
   WHERE v."market_id" = NEW."market_id" AND v."id" = NEW."plan_version_id" FOR SHARE;
  IF parent_state IN ('published', 'discarded') THEN
    RAISE EXCEPTION 'memberships.plan_offers: the offers of a % version never change', parent_state
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

-- A closed schedule is history.
CREATE FUNCTION "memberships"."plan_schedules_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'memberships.plan_schedules: never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."state" = 'closed' THEN
    RAISE EXCEPTION 'memberships.plan_schedules: a closed schedule never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "plan_schedules_guard" BEFORE UPDATE OR DELETE ON "memberships"."plan_schedules"
  FOR EACH ROW EXECUTE FUNCTION "memberships"."plan_schedules_guard"();
CREATE TRIGGER "plan_schedules_no_truncate" BEFORE TRUNCATE ON "memberships"."plan_schedules"
  FOR EACH STATEMENT EXECUTE FUNCTION "memberships"."plan_schedules_guard"();

-- Grants: only what this build writes. Retiring a plan and changing its rank are not here yet.
GRANT UPDATE ("status", "version", "updated_at", "updated_by_account_id")
  ON TABLE "memberships"."programs" TO "mondapac_app";
GRANT UPDATE ("state", "number", "based_on_number", "published_at", "published_by_account_id", "reason",
    "applies_to_members")
  ON TABLE "memberships"."plan_versions" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("state", "outcome", "published_number", "version", "updated_at",
    "updated_by_account_id")
  ON TABLE "memberships"."plan_schedules" TO "mondapac_app";
