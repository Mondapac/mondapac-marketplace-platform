-- A second admin for the law and tax rules (ADR-0073 decision 10.2, ADR-0076).
--   settings.law_rule_proposals: a change of a rule, its cancellation or the end of a legal hold that one
--   admin proposed and another one approves. The two-step code names the row. Closed once (applied or
--   withdrawn), never changed otherwise and never deleted. A new, empty table: no backfill and no lock on
--   an existing one.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "settings"."law_rule_proposals" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "rule" VARCHAR(50) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "values" JSONB,
    "starts_on" DATE,
    "follows_id" UUID,
    "version_id" UUID,
    "hold_seq" INTEGER,
    "reason" TEXT NOT NULL,
    "proposed_at" TIMESTAMPTZ(6) NOT NULL,
    "proposed_by" UUID NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,

    CONSTRAINT "law_rule_proposals_pkey" PRIMARY KEY ("market_id","id")
);

-- Hand-written: one open proposal per rule, the shape rules, and the guard. The names of the rules and
-- the limits of their values are not repeated here: what is approved goes through law_rule_versions.
CREATE UNIQUE INDEX "law_rule_proposals_open_key" ON "settings"."law_rule_proposals"
  ("market_id", "rule") WHERE "state" = 'open';

ALTER TABLE "settings"."law_rule_proposals"
  ADD CONSTRAINT "law_rule_proposals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "law_rule_proposals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "law_rule_proposals_rule_check" CHECK ("rule" ~ '^[a-z][a-z0-9-]{1,49}$'),
  ADD CONSTRAINT "law_rule_proposals_kind_check" CHECK (
    CASE "kind"
      WHEN 'schedule' THEN "values" IS NOT NULL AND jsonb_typeof("values") = 'object'
        AND "version_id" IS NULL AND "hold_seq" IS NULL
      WHEN 'cancel' THEN "version_id" IS NOT NULL AND "hold_seq" IS NULL
        AND "values" IS NULL AND "starts_on" IS NULL AND "follows_id" IS NULL
      WHEN 'release' THEN "hold_seq" IS NOT NULL AND "hold_seq" >= 1 AND "version_id" IS NULL
        AND "values" IS NULL AND "starts_on" IS NULL AND "follows_id" IS NULL
      ELSE false
    END),
  ADD CONSTRAINT "law_rule_proposals_reason_check" CHECK (
    char_length("reason") BETWEEN 10 AND 500 AND "reason" = btrim("reason")),
  ADD CONSTRAINT "law_rule_proposals_state_check" CHECK ("state" IN ('open', 'applied', 'withdrawn')),
  ADD CONSTRAINT "law_rule_proposals_closed_check" CHECK (
    ("state" = 'open') = ("closed_at" IS NULL)
    AND ("closed_at" IS NULL) = ("closed_by" IS NULL)
    AND ("closed_at" IS NULL OR "closed_at" >= "proposed_at"));

-- A proposal starts open, and what the two-step code covers cannot change under it.
CREATE FUNCTION "settings"."guard_law_rule_proposal"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'open' THEN
      RAISE EXCEPTION 'settings.law_rule_proposals: a proposal starts open'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."state" <> 'open' OR NEW."state" = 'open' THEN
    RAISE EXCEPTION 'settings.law_rule_proposals: a proposal is closed once'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'state' - 'closed_at' - 'closed_by')
     IS DISTINCT FROM (to_jsonb(OLD) - 'state' - 'closed_at' - 'closed_by') THEN
    RAISE EXCEPTION 'settings.law_rule_proposals: a proposal never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "law_rule_proposals_guard" BEFORE INSERT OR UPDATE ON "settings"."law_rule_proposals"
  FOR EACH ROW EXECUTE FUNCTION "settings"."guard_law_rule_proposal"();
CREATE TRIGGER "law_rule_proposals_no_delete" BEFORE DELETE ON "settings"."law_rule_proposals"
  FOR EACH ROW EXECUTE FUNCTION "settings"."reject_mutation"();
CREATE TRIGGER "law_rule_proposals_no_truncate" BEFORE TRUNCATE ON "settings"."law_rule_proposals"
  FOR EACH STATEMENT EXECUTE FUNCTION "settings"."reject_mutation"();

-- Grants (database-designer): rows are added and closed, never changed otherwise or deleted.
GRANT SELECT, INSERT, UPDATE ("state", "closed_at", "closed_by")
  ON TABLE "settings"."law_rule_proposals" TO "mondapac_app";

COMMIT;
