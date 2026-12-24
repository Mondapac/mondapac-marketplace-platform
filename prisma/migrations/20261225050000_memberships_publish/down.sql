-- Reverses 20261225050000_memberships_publish: the grants, the schedules, and the versions that wait
-- for a start or were set aside, with their offers. What is published stays published: members of a
-- version keep it, and the sellers' plans go on from their live versions.
SET lock_timeout = '5s';

REVOKE UPDATE ("status", "version", "updated_at", "updated_by_account_id")
  ON TABLE "memberships"."programs" FROM "mondapac_app";
REVOKE UPDATE ("state", "number", "based_on_number", "published_at", "published_by_account_id", "reason",
    "applies_to_members")
  ON TABLE "memberships"."plan_versions" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."plan_schedules" FROM "mondapac_app";

DROP INDEX "memberships"."members_market_id_plan_id_idx";
DROP INDEX "memberships"."member_sources_market_id_plan_id_idx";

DROP TABLE "memberships"."plan_schedules";
DROP FUNCTION "memberships"."plan_schedules_guard"();

ALTER TABLE "memberships"."plan_offers" DISABLE TRIGGER "plan_offers_guard";
ALTER TABLE "memberships"."plan_versions" DISABLE TRIGGER "plan_versions_guard";
DELETE FROM "memberships"."plan_offers" o USING "memberships"."plan_versions" v
 WHERE v."market_id" = o."market_id" AND v."id" = o."plan_version_id"
   AND v."state" IN ('scheduled', 'discarded');
DELETE FROM "memberships"."plan_versions" WHERE "state" IN ('scheduled', 'discarded');
ALTER TABLE "memberships"."plan_versions" ENABLE TRIGGER "plan_versions_guard";
ALTER TABLE "memberships"."plan_offers" ENABLE TRIGGER "plan_offers_guard";

CREATE OR REPLACE FUNCTION "memberships"."plan_versions_guard"() RETURNS trigger LANGUAGE plpgsql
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

ALTER TABLE "memberships"."plan_versions"
  DROP CONSTRAINT "plan_versions_state_check",
  ADD CONSTRAINT "plan_versions_state_check" CHECK (
    ("state" = 'draft' AND "number" IS NULL AND "published_at" IS NULL
      AND "published_by_account_id" IS NULL AND "reason" IS NULL)
    OR ("state" = 'published' AND "number" IS NOT NULL AND "number" >= 1 AND "published_at" IS NOT NULL));
ALTER TABLE "memberships"."plan_versions" DROP COLUMN "applies_to_members";
