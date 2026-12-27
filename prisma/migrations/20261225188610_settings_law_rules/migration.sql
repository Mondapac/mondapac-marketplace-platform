-- Law and tax rules (ADR-0076): the numbers a law or an adviser sets, as dated versions.
--   settings.law_rule_versions: one row is a whole rule (all its values) from a start on. It is
--   scheduled with a two-step code, cancelled before its start or never, and never changed otherwise.
--   The live versions of a rule are one chain: each names the one it follows and starts after it.
--   No row: the Market's configuration applies. A new, empty table: no backfill and no lock on an
--   existing one.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "settings"."law_rule_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "rule" VARCHAR(50) NOT NULL,
    "values" JSONB NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "follows_id" UUID,
    "reason" TEXT NOT NULL,
    "scheduled_at" TIMESTAMPTZ(6) NOT NULL,
    "scheduled_by" UUID NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "law_rule_versions_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "law_rule_versions_market_id_rule_id_key" ON "settings"."law_rule_versions"("market_id", "rule", "id");

-- CreateIndex
CREATE INDEX "law_rule_versions_market_id_scheduled_at_id_idx" ON "settings"."law_rule_versions"("market_id", "scheduled_at" DESC, "id" DESC);

-- AddForeignKey
ALTER TABLE "settings"."law_rule_versions" ADD CONSTRAINT "law_rule_versions_market_id_rule_follows_id_fkey" FOREIGN KEY ("market_id", "rule", "follows_id") REFERENCES "settings"."law_rule_versions"("market_id", "rule", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: one live version follows another (or the Market's configuration), so the chain of a
-- rule never forks; and no two live versions of a rule start together. The second index also serves
-- the read of the version in force.
CREATE UNIQUE INDEX "law_rule_versions_live_follows_key" ON "settings"."law_rule_versions"
  ("market_id", "rule", "follows_id") NULLS NOT DISTINCT WHERE "cancelled_at" IS NULL;
CREATE UNIQUE INDEX "law_rule_versions_live_starts_at_key" ON "settings"."law_rule_versions"
  ("market_id", "rule", "starts_at") WHERE "cancelled_at" IS NULL;

-- Hand-written: a whole number in a range, for the values below; anything else is false.
CREATE FUNCTION "settings"."law_rule_number_fits"("value" jsonb, "low" bigint, "high" bigint)
  RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN "value" IS NULL OR jsonb_typeof("value") <> 'number' THEN false
    WHEN ("value" #>> '{}') !~ '^[0-9]{1,15}$' THEN false
    ELSE ("value" #>> '{}')::bigint BETWEEN "low" AND "high"
  END
$$;

-- Hand-written: every rule names its exact values and their limits, the same as the registry in
-- modules/settings/domain/law-rules.ts. A rule added later brings a check of its own and replaces the
-- list of names (law_rule_versions_rule_check) only.
ALTER TABLE "settings"."law_rule_versions"
  ADD CONSTRAINT "law_rule_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "law_rule_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('invoice-limits', 'tax-status-evidence', 'tax-year')),
  ADD CONSTRAINT "law_rule_versions_invoice_limits_check" CHECK (
    CASE WHEN "rule" <> 'invoice-limits' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'requiredMinor' - 'buyerDetailsMinor' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'requiredMinor', 0, 100000000)
        AND "settings"."law_rule_number_fits"("values" -> 'buyerDetailsMinor', 0, 100000000)
        AND ("values" -> 'requiredMinor') <= ("values" -> 'buyerDetailsMinor')
    END),
  ADD CONSTRAINT "law_rule_versions_tax_status_evidence_check" CHECK (
    CASE WHEN "rule" <> 'tax-status-evidence' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'retentionDays' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'retentionDays', 1827, 7305)
    END),
  ADD CONSTRAINT "law_rule_versions_tax_year_check" CHECK (
    CASE WHEN "rule" <> 'tax-year' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'startMonth' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'startMonth', 1, 12)
    END),
  ADD CONSTRAINT "law_rule_versions_never_backdated_check" CHECK ("starts_at" >= "scheduled_at"),
  ADD CONSTRAINT "law_rule_versions_follows_check" CHECK ("follows_id" <> "id"),
  ADD CONSTRAINT "law_rule_versions_reasons_check" CHECK (
    char_length("reason") BETWEEN 10 AND 500 AND "reason" = btrim("reason")
    AND char_length("cancel_reason") BETWEEN 10 AND 500 AND "cancel_reason" = btrim("cancel_reason")),
  ADD CONSTRAINT "law_rule_versions_cancelled_check" CHECK (
    ("cancelled_at" IS NULL) = ("cancelled_by" IS NULL)
    AND ("cancelled_at" IS NULL) = ("cancel_reason" IS NULL)
    AND ("cancelled_at" IS NULL OR "cancelled_at" < "starts_at"));

-- Hand-written: what may happen to a version, for every role, the owner included, against the clock of
-- the database too. "Now" is the clock of the node: up to five minutes behind and one ahead. A later
-- start is more than a minute away, and so is every start that is cancelled, because a decision commits
-- a few seconds after this check.
CREATE FUNCTION "settings"."guard_law_rule_version"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  cancelling constant text[] := ARRAY['cancelled_at', 'cancelled_by', 'cancel_reason'];
  allowed boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    allowed := NEW."cancelled_at" IS NULL
      AND NEW."scheduled_at" BETWEEN clock_timestamp() - interval '5 minutes' AND clock_timestamp() + interval '1 minute'
      AND (NEW."starts_at" = NEW."scheduled_at" OR NEW."starts_at" > clock_timestamp() + interval '1 minute')
      AND (NEW."follows_id" IS NULL OR EXISTS (
        SELECT 1 FROM "settings"."law_rule_versions" AS f
        WHERE f."market_id" = NEW."market_id" AND f."rule" = NEW."rule" AND f."id" = NEW."follows_id"
          AND f."cancelled_at" IS NULL AND f."starts_at" < NEW."starts_at"
        -- Whoever cancels it meanwhile waits, and then sees this one.
        FOR SHARE));
  ELSE
    allowed := OLD."cancelled_at" IS NULL AND NEW."cancelled_at" IS NOT NULL
      AND NEW."cancelled_at" BETWEEN clock_timestamp() - interval '5 minutes' AND clock_timestamp() + interval '1 minute'
      AND OLD."starts_at" > clock_timestamp() + interval '1 minute'
      AND to_jsonb(NEW) - cancelling = to_jsonb(OLD) - cancelling
      AND NOT EXISTS (
        SELECT 1 FROM "settings"."law_rule_versions" AS n
        WHERE n."market_id" = OLD."market_id" AND n."rule" = OLD."rule" AND n."follows_id" = OLD."id"
          AND n."cancelled_at" IS NULL);
  END IF;
  IF allowed THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'settings.law_rule_versions: this % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "law_rule_versions_guard" BEFORE INSERT OR UPDATE ON "settings"."law_rule_versions"
  FOR EACH ROW EXECUTE FUNCTION "settings"."guard_law_rule_version"();
CREATE TRIGGER "law_rule_versions_no_delete" BEFORE DELETE ON "settings"."law_rule_versions"
  FOR EACH ROW EXECUTE FUNCTION "settings"."reject_mutation"();
CREATE TRIGGER "law_rule_versions_no_truncate" BEFORE TRUNCATE ON "settings"."law_rule_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "settings"."reject_mutation"();

-- Grants (database-designer): rows are added and cancelled, never changed otherwise or deleted. The
-- CHECK runs its function as the writing role.
GRANT SELECT, INSERT, UPDATE ("cancelled_at", "cancelled_by", "cancel_reason")
  ON TABLE "settings"."law_rule_versions" TO "mondapac_app";
REVOKE EXECUTE ON FUNCTION "settings"."law_rule_number_fits"(jsonb, bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "settings"."law_rule_number_fits"(jsonb, bigint, bigint) TO "mondapac_app";

COMMIT;
