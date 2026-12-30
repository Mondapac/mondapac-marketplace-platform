-- The month end package (accounting 3.2; docs/modules/reporting/notes.md, "Month end package"): one row is a
-- request for the package of one month and what came of it. One new, empty table: independent of every other
-- migration. The files are in the private object storage; the row holds their key and checksum.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hand-written: Prisma sends the statements of a file one by one, so all or nothing is said here.
BEGIN;

-- CreateTable
CREATE TABLE "reporting"."month_end_packages" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "requested_by" UUID,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "taken_at" TIMESTAMPTZ(6),
    "takes" SMALLINT NOT NULL DEFAULT 0,
    "finished_at" TIMESTAMPTZ(6),
    "failure" VARCHAR(32),
    "version" INTEGER,
    "object_key" VARCHAR(200),
    "bytes" INTEGER,
    "sha256" CHAR(64),
    "digest" CHAR(64),
    "figures" JSONB,
    "purged_at" TIMESTAMPTZ(6),

    CONSTRAINT "month_end_packages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "month_end_packages_market_id_month_requested_at_idx" ON "reporting"."month_end_packages"("market_id", "month", "requested_at");

-- CreateIndex
CREATE UNIQUE INDEX "month_end_packages_market_id_month_version_key" ON "reporting"."month_end_packages"("market_id", "month", "version");

-- Hand-written: one request of a month waits at a time, so two people who press the button get one package.
CREATE UNIQUE INDEX "month_end_packages_waiting_key" ON "reporting"."month_end_packages" ("market_id", "month")
  WHERE "state" = 'waiting';

-- Hand-written: value CHECKs. The states and reasons are those of modules/reporting/domain/month-end-package.ts;
-- five years is the least of the law rule `accounting-packages`.
ALTER TABLE "reporting"."month_end_packages"
  ADD CONSTRAINT "month_end_packages_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "month_end_packages_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "month_end_packages_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "month_end_packages_state_check" CHECK ("state" IN ('waiting', 'ready', 'unchanged', 'failed')),
  ADD CONSTRAINT "month_end_packages_taken_check" CHECK ("takes" BETWEEN 0 AND 10 AND ("takes" = 0) = ("taken_at" IS NULL)),
  ADD CONSTRAINT "month_end_packages_finished_check" CHECK (
    ("state" = 'waiting') = ("finished_at" IS NULL) AND "finished_at" >= "requested_at"),
  ADD CONSTRAINT "month_end_packages_failure_check" CHECK (
    ("state" = 'failed') = ("failure" IS NOT NULL)
    AND "failure" IN ('history-not-ready', 'not-tied', 'storage-unavailable', 'too-large', 'unexpected')),
  ADD CONSTRAINT "month_end_packages_ready_check" CHECK (
    CASE WHEN "state" = 'ready' THEN
      "version" >= 1 AND "bytes" > 0 AND "sha256" ~ '^[0-9a-f]{64}$' AND "digest" ~ '^[0-9a-f]{64}$'
      AND "object_key" LIKE 'reporting/month-end/' || "market_id" || '/%' AND jsonb_typeof("figures") = 'object'
      AND num_nulls("version", "object_key", "bytes", "sha256", "digest", "figures") = 0
    ELSE num_nonnulls("version", "object_key", "bytes", "sha256", "digest", "figures", "purged_at") = 0
    END),
  ADD CONSTRAINT "month_end_packages_purged_check" CHECK (
    ("purged_at" AT TIME ZONE 'UTC') >= ("finished_at" AT TIME ZONE 'UTC') + interval '5 years');

-- Hand-written: what may happen to a row, for every role, the owner included. A request begins empty, is
-- taken and ends once. A version never changes: only its file goes, and that is written down once.
CREATE FUNCTION "reporting"."guard_month_end_package"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  asked constant text[] := ARRAY['id', 'market_id', 'tenant_id', 'month', 'requested_by', 'requested_at'];
  held jsonb;
  given jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."state" = 'waiting' AND NEW."takes" = 0 THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    held := to_jsonb(OLD);
    given := to_jsonb(NEW);
    IF OLD."state" = 'waiting' AND NEW."takes" >= OLD."takes" AND NOT EXISTS (
      SELECT 1 FROM unnest(asked) AS a(name) WHERE held -> a.name IS DISTINCT FROM given -> a.name) THEN
      RETURN NEW;
    END IF;
    IF OLD."state" = 'ready' AND OLD."purged_at" IS NULL AND NEW."purged_at" IS NOT NULL
      AND held - 'purged_at' = given - 'purged_at' THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'reporting.month_end_packages: this % is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
END; $$;

CREATE FUNCTION "reporting"."reject_month_end_truncate"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'reporting.%: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "month_end_packages_guard" BEFORE INSERT OR UPDATE OR DELETE ON "reporting"."month_end_packages"
  FOR EACH ROW EXECUTE FUNCTION "reporting"."guard_month_end_package"();
CREATE TRIGGER "month_end_packages_no_truncate" BEFORE TRUNCATE ON "reporting"."month_end_packages"
  FOR EACH STATEMENT EXECUTE FUNCTION "reporting"."reject_month_end_truncate"();

-- Grants (database-designer). A trigger function gets none (platform.md 10.2).
GRANT SELECT, INSERT, UPDATE ("state", "taken_at", "takes", "finished_at", "failure", "version", "object_key",
  "bytes", "sha256", "digest", "figures", "purged_at") ON TABLE "reporting"."month_end_packages" TO "mondapac_app";

COMMIT;
