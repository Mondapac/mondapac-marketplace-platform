-- Mondapac's own registration for the Market's indirect tax, as dated periods (ADR-0073 decision 6; tax
-- section PR 1.8): one new table, nothing existing is changed and nothing is backfilled or seeded, so the
-- status starts as unknown, which is what a node of the release before assumes.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "tax"."own_registrations" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "registered" BOOLEAN NOT NULL,
    "starts_on" DATE NOT NULL,
    "time_zone" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "replaces_id" UUID,
    "orders_affected" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(6),
    "recorded_by" UUID,
    "record_reason" TEXT,
    "ended_at" TIMESTAMPTZ(6),
    "ended_by" UUID,
    "withdraw_reason" TEXT,

    CONSTRAINT "own_registrations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "own_registrations_market_id_replaces_id_idx" ON "tax"."own_registrations"("market_id", "replaces_id");

-- CreateIndex
CREATE UNIQUE INDEX "own_registrations_market_id_id_key" ON "tax"."own_registrations"("market_id", "id");

-- AddForeignKey
ALTER TABLE "tax"."own_registrations" ADD CONSTRAINT "own_registrations_market_id_replaces_id_fkey" FOREIGN KEY ("market_id", "replaces_id") REFERENCES "tax"."own_registrations"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: CHECKs.
ALTER TABLE "tax"."own_registrations"
  ADD CONSTRAINT "own_registrations_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "own_registrations_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- `starts_at` is midnight of `starts_on` in `time_zone`, so never more than a day from it.
  ADD CONSTRAINT "own_registrations_start_check" CHECK (
    "starts_on" >= DATE '2000-01-01'
    AND char_length("time_zone") BETWEEN 1 AND 64
    AND "starts_at" BETWEEN ("starts_on"::timestamp AT TIME ZONE 'UTC') - INTERVAL '1 day'
      AND ("starts_on"::timestamp AT TIME ZONE 'UTC') + INTERVAL '1 day'),
  ADD CONSTRAINT "own_registrations_replaces_id_check" CHECK ("replaces_id" <> "id"),
  ADD CONSTRAINT "own_registrations_orders_affected_check" CHECK ("orders_affected" >= 0),
  ADD CONSTRAINT "own_registrations_reasons_check" CHECK (
    char_length("record_reason") BETWEEN 10 AND 500
    AND char_length("withdraw_reason") BETWEEN 10 AND 500),
  -- The step a row is at says exactly which of its columns are filled, and its version.
  ADD CONSTRAINT "own_registrations_status_check" CHECK (
    "status" IN ('draft', 'recorded', 'replaced', 'withdrawn')
    AND "version" = CASE "status" WHEN 'draft' THEN 1 WHEN 'recorded' THEN 2 ELSE 3 END),
  ADD CONSTRAINT "own_registrations_recorded_check" CHECK (
    ("status" <> 'draft') = ("recorded_at" IS NOT NULL)
    AND ("status" <> 'draft') = ("recorded_by" IS NOT NULL)
    AND ("status" <> 'draft') = ("record_reason" IS NOT NULL)),
  ADD CONSTRAINT "own_registrations_ended_check" CHECK (
    ("status" IN ('replaced', 'withdrawn')) = ("ended_at" IS NOT NULL)
    AND ("status" IN ('replaced', 'withdrawn')) = ("ended_by" IS NOT NULL)
    AND ("status" = 'withdrawn') = ("withdraw_reason" IS NOT NULL));

-- Hand-written: one prepared period of a Market, and never two recorded ones with one start (Prisma does
-- not model a partial index). The second one also serves the read of the period in force.
CREATE UNIQUE INDEX "own_registrations_market_id_draft_key"
  ON "tax"."own_registrations" ("market_id") WHERE "status" = 'draft';
CREATE UNIQUE INDEX "own_registrations_market_id_starts_at_recorded_key"
  ON "tax"."own_registrations" ("market_id", "starts_at") WHERE "status" = 'recorded';

-- Hand-written: a period is inserted as a draft, a draft is recorded or removed, a recorded period only
-- ends, and nothing else of a row ever changes (ADR-0073 decision 10.5), for every role.
CREATE FUNCTION "tax"."guard_own_registration"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  recording constant text[] := ARRAY['status', 'version', 'recorded_at', 'recorded_by', 'record_reason'];
  ending constant text[] := ARRAY['status', 'version', 'ended_at', 'ended_by', 'withdraw_reason'];
  allowed text[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'draft' THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD."status" = 'draft' THEN RETURN OLD; END IF;
  ELSE
    allowed := CASE
      WHEN OLD."status" = 'draft' AND NEW."status" = 'recorded' THEN recording
      WHEN OLD."status" = 'recorded' AND NEW."status" IN ('replaced', 'withdrawn') THEN ending
    END;
    IF allowed IS NOT NULL AND to_jsonb(NEW) - allowed = to_jsonb(OLD) - allowed THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'tax.own_registrations: % of a % period is not allowed', TG_OP,
    CASE WHEN TG_OP = 'INSERT' THEN NEW."status" ELSE OLD."status" END
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "own_registrations_guard" BEFORE INSERT OR UPDATE OR DELETE ON "tax"."own_registrations"
  FOR EACH ROW EXECUTE FUNCTION "tax"."guard_own_registration"();
CREATE TRIGGER "own_registrations_no_truncate" BEFORE TRUNCATE ON "tax"."own_registrations"
  FOR EACH STATEMENT EXECUTE FUNCTION "tax"."reject_truncate"();

-- Grants (database-designer), to mondapac_app only.
GRANT SELECT, INSERT, DELETE, UPDATE ("status", "version", "recorded_at", "recorded_by",
  "record_reason", "ended_at", "ended_by", "withdraw_reason")
  ON TABLE "tax"."own_registrations" TO "mondapac_app";

COMMIT;
