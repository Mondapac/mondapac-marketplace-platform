-- Rate versions (ADR-0073 decision 1; tax section PR 0.3): a tax strategy becomes a dated version. A
-- draft is edited or removed; a scheduled version never changes again and is only cancelled, before
-- its start. Orders keep their `tax_strategy_id`, which now names a version.
--
-- The table holds a handful of rows an admin typed, so the CHECKs are validated here. Safety: a
-- blocked statement fails, not queues. `kind`, `config`, `active` and their rights stay for the nodes
-- of the release before (ADR-0073, release order 2) and go in a later migration
-- (FE-20261225-tax-rates-drop-old-columns).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hand-written: a strategy in force with a damaged rate stops the migration before it changes anything:
-- once taken over it could be neither read nor edited. Repair it in the release before, then deploy again.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT "kind", "config",
             ("config" -> CASE "kind" WHEN 'flat-rate' THEN 'rateBps' ELSE 'defaultRateBps' END)::text AS "raw"
      FROM "tax"."tax_strategies" WHERE "active"
    ) AS s
    WHERE CASE
      WHEN s."raw" IS NULL OR s."raw" !~ '^[0-9]{1,4}$' THEN true
      WHEN s."raw"::integer > 5000 THEN true
      WHEN s."kind" = 'flat-rate' THEN false
      WHEN s."kind" <> 'by-category' THEN true
      WHEN jsonb_typeof(s."config" -> 'categoryRatesBps') IS DISTINCT FROM 'object' THEN true
      ELSE jsonb_path_exists(s."config" -> 'categoryRatesBps',
        'strict $.* ? (@.type() != "number" || @ < 0 || @ > 5000 || @ != @.floor())')
    END
  ) THEN
    RAISE EXCEPTION 'tax.tax_strategies: the active strategy holds a damaged rate; repair it first'
      USING ERRCODE = 'check_violation';
  END IF;
END; $$;

-- Hand-written: Prisma sends the statements of a file one by one, so all or nothing is said here. The
-- lock keeps a node of the release before from writing between the copy of the rates and the trigger.
BEGIN;
LOCK TABLE "tax"."tax_strategies" IN ACCESS EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "tax"."tax_strategies"
  ALTER COLUMN "kind" DROP NOT NULL,
  ALTER COLUMN "config" DROP NOT NULL,
  ADD COLUMN "status" TEXT,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "category_rates_bps" JSONB,
  ADD COLUMN "delivery_rate_bps" INTEGER,
  ADD COLUMN "commission_rate_bps" INTEGER,
  ADD COLUMN "default_rate_bps" INTEGER,
  ADD COLUMN "unnamed_category_rate_bps" INTEGER,
  ADD COLUMN "starts_at" TIMESTAMPTZ(6),
  ADD COLUMN "starts_now" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "scheduled_at" TIMESTAMPTZ(6),
  ADD COLUMN "scheduled_by" UUID,
  ADD COLUMN "schedule_reason" TEXT,
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(6),
  ADD COLUMN "cancelled_by" UUID,
  ADD COLUMN "cancel_reason" TEXT;

-- CreateTable
CREATE TABLE "tax"."rate_locks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "touched_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "rate_locks_pkey" PRIMARY KEY ("market_id")
);

-- Hand-written: every stored strategy keeps the rates it gives today. What it does not name (a
-- category, a delivery, the commission) takes its own default or flat rate. The active one is taken
-- over: scheduled, with no start, because nobody recorded one. Every other one is `retired`. A value
-- of a retired row that is no rate stays null.
UPDATE "tax"."tax_strategies" AS s
SET "status" = CASE WHEN s."active" THEN 'scheduled' ELSE 'retired' END,
    "category_rates_bps" = CASE
      WHEN s."kind" = 'by-category' AND jsonb_typeof(s."config" -> 'categoryRatesBps') = 'object'
        THEN s."config" -> 'categoryRatesBps'
      WHEN s."kind" = 'flat-rate' THEN '{}'::jsonb
    END,
    "delivery_rate_bps" = r."rate",
    "commission_rate_bps" = r."rate",
    "default_rate_bps" = r."rate",
    "unnamed_category_rate_bps" = r."rate"
FROM (
  SELECT "id", CASE WHEN "raw" ~ '^[0-9]{1,4}$' THEN CASE WHEN "raw"::integer <= 5000 THEN "raw"::integer END END AS "rate"
  FROM (
    SELECT "id",
           ("config" -> CASE "kind" WHEN 'flat-rate' THEN 'rateBps' ELSE 'defaultRateBps' END)::text AS "raw"
    FROM "tax"."tax_strategies"
  ) AS c
) AS r
WHERE r."id" = s."id";

ALTER TABLE "tax"."tax_strategies" ALTER COLUMN "status" SET NOT NULL;

-- Hand-written: value CHECKs. `unnamed_category_rate_bps` marks a strategy of the release before: only
-- such a one has no start, and a version made here names every category.
ALTER TABLE "tax"."tax_strategies"
  ADD CONSTRAINT "tax_strategies_status_check" CHECK ("status" IN ('draft', 'scheduled', 'cancelled', 'retired')),
  ADD CONSTRAINT "tax_strategies_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "tax_strategies_rates_check" CHECK (
    "status" = 'retired' OR (
      "category_rates_bps" IS NOT NULL AND "delivery_rate_bps" IS NOT NULL
      AND "commission_rate_bps" IS NOT NULL AND "default_rate_bps" IS NOT NULL)),
  ADD CONSTRAINT "tax_strategies_category_rates_check" CHECK (
    CASE
      WHEN "category_rates_bps" IS NULL THEN true
      WHEN jsonb_typeof("category_rates_bps") <> 'object' THEN false
      ELSE "status" = 'retired' OR NOT jsonb_path_exists("category_rates_bps",
        'strict $.* ? (@.type() != "number" || @ < 0 || @ > 5000 || @ != @.floor())')
    END),
  ADD CONSTRAINT "tax_strategies_rate_range_check" CHECK (
    "delivery_rate_bps" BETWEEN 0 AND 5000 AND "commission_rate_bps" BETWEEN 0 AND 5000
    AND "default_rate_bps" BETWEEN 0 AND 5000 AND "unnamed_category_rate_bps" BETWEEN 0 AND 5000),
  ADD CONSTRAINT "tax_strategies_draft_check" CHECK (
    "status" <> 'draft' OR (
      "unnamed_category_rate_bps" IS NULL AND ("starts_at" IS NULL) = "starts_now"
      AND "scheduled_at" IS NULL AND "scheduled_by" IS NULL AND "schedule_reason" IS NULL)),
  ADD CONSTRAINT "tax_strategies_scheduled_check" CHECK (
    "status" NOT IN ('scheduled', 'cancelled')
    OR ("unnamed_category_rate_bps" IS NULL AND "starts_at" IS NOT NULL AND "scheduled_at" IS NOT NULL
      AND "scheduled_by" IS NOT NULL AND "schedule_reason" IS NOT NULL)
    OR ("status" = 'scheduled' AND "unnamed_category_rate_bps" IS NOT NULL AND "starts_at" IS NULL
      AND "scheduled_at" IS NULL AND "scheduled_by" IS NULL AND "schedule_reason" IS NULL)),
  ADD CONSTRAINT "tax_strategies_cancelled_check" CHECK (
    ("status" = 'cancelled') = ("cancelled_at" IS NOT NULL)
    AND ("status" = 'cancelled') = ("cancelled_by" IS NOT NULL)
    AND ("status" = 'cancelled') = ("cancel_reason" IS NOT NULL)),
  ADD CONSTRAINT "tax_strategies_cancelled_before_start_check" CHECK ("cancelled_at" < "starts_at"),
  ADD CONSTRAINT "tax_strategies_never_backdated_check" CHECK ("starts_at" >= "scheduled_at"),
  ADD CONSTRAINT "tax_strategies_reasons_check" CHECK (
    char_length("schedule_reason") BETWEEN 10 AND 500 AND char_length("cancel_reason") BETWEEN 10 AND 500);

ALTER TABLE "tax"."rate_locks"
  ADD CONSTRAINT "rate_locks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "rate_locks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Hand-written: two uncancelled versions of a Market never share a start, "unknown" included. The
-- index also finds the rows of the read at checkout.
CREATE UNIQUE INDEX "tax_strategies_market_id_starts_at_scheduled_key"
  ON "tax"."tax_strategies" ("market_id", "starts_at") NULLS NOT DISTINCT WHERE "status" = 'scheduled';

-- Hand-written: what may happen to a version, for every role, the owner included. The start is checked
-- against the clock of the database too, and a day's start must be a minute away: a decision commits a few
-- seconds after this check, and an order must never name a version that was cancelled, or was scheduled
-- after its start. "Now" is the clock of the node: up to five minutes
-- behind, and ahead no more than the minute in which nothing is cancelled.
CREATE FUNCTION "tax"."guard_rate_version"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- What each step may change; everything else must stay as it was.
  draft_edit constant text[] := ARRAY['name', 'category_rates_bps', 'delivery_rate_bps', 'commission_rate_bps',
    'default_rate_bps', 'starts_at', 'starts_now', 'version', 'updated_at', 'updated_by'];
  scheduling constant text[] := ARRAY['status', 'starts_at', 'scheduled_at', 'scheduled_by', 'schedule_reason',
    'version', 'updated_at', 'updated_by'];
  cancelling constant text[] := ARRAY['status', 'cancelled_at', 'cancelled_by', 'cancel_reason', 'version',
    'updated_at', 'updated_by'];
  allowed text[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'draft' AND NOT NEW."active" THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD."status" = 'draft' THEN RETURN OLD; END IF;
  ELSE
    allowed := CASE
      WHEN OLD."status" = 'draft' AND NEW."status" = 'draft' THEN draft_edit
      WHEN OLD."status" = 'draft' AND NEW."status" = 'scheduled'
        AND CASE WHEN OLD."starts_now"
          THEN NEW."starts_at" BETWEEN clock_timestamp() - interval '5 minutes'
            AND clock_timestamp() + interval '1 minute'
          ELSE NEW."starts_at" = OLD."starts_at" AND NEW."starts_at" > clock_timestamp() + interval '1 minute'
        END THEN scheduling
      WHEN OLD."status" = 'scheduled' AND NEW."status" = 'cancelled'
        AND OLD."starts_at" > clock_timestamp() + interval '1 minute' THEN cancelling
    END;
    IF allowed IS NOT NULL AND NEW."version" = OLD."version" + 1
      AND to_jsonb(NEW) - allowed = to_jsonb(OLD) - allowed THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'tax.tax_strategies: % of a % version is not allowed', TG_OP,
    CASE WHEN TG_OP = 'INSERT' THEN NEW."status" ELSE OLD."status" END
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE FUNCTION "tax"."reject_truncate"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'tax.%: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "tax_strategies_guard" BEFORE INSERT OR UPDATE OR DELETE ON "tax"."tax_strategies"
  FOR EACH ROW EXECUTE FUNCTION "tax"."guard_rate_version"();
CREATE TRIGGER "tax_strategies_no_truncate" BEFORE TRUNCATE ON "tax"."tax_strategies"
  FOR EACH STATEMENT EXECUTE FUNCTION "tax"."reject_truncate"();

-- Grants (database-designer). A trigger function gets none (platform.md 10.2).
GRANT UPDATE ("status", "version", "category_rates_bps", "delivery_rate_bps", "commission_rate_bps",
  "default_rate_bps", "starts_at", "starts_now", "scheduled_at", "scheduled_by", "schedule_reason",
  "cancelled_at", "cancelled_by", "cancel_reason") ON TABLE "tax"."tax_strategies" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("touched_at") ON TABLE "tax"."rate_locks" TO "mondapac_app";

COMMIT;
