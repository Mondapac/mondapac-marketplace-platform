-- Reverses 20261225187000_tax_rate_versions. The version taken over and the retired ones are strategies
-- again, unchanged. Refused once a version made with this release has started: orders name it, and the
-- release before would charge the old rates (ADR-0073, release order 2). Until then the drafts, the
-- cancelled and the not yet started versions are deleted.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- The lock comes first, so a version that is being scheduled is seen by the check.
BEGIN;
LOCK TABLE "tax"."tax_strategies" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "tax"."tax_strategies" WHERE "status" = 'scheduled' AND "starts_at" <= clock_timestamp() + interval '1 minute'
  ) THEN
    RAISE EXCEPTION 'tax.tax_strategies: a rate version has started; this migration cannot be reversed';
  END IF;
END; $$;

DROP TRIGGER "tax_strategies_no_truncate" ON "tax"."tax_strategies";
DROP TRIGGER "tax_strategies_guard" ON "tax"."tax_strategies";
DROP FUNCTION "tax"."reject_truncate"();
DROP FUNCTION "tax"."guard_rate_version"();

DELETE FROM "tax"."tax_strategies" WHERE "kind" IS NULL;

DROP INDEX "tax"."tax_strategies_market_id_starts_at_scheduled_key";
DROP TABLE "tax"."rate_locks";

ALTER TABLE "tax"."tax_strategies"
  DROP CONSTRAINT "tax_strategies_status_check",
  DROP CONSTRAINT "tax_strategies_version_check",
  DROP CONSTRAINT "tax_strategies_rates_check",
  DROP CONSTRAINT "tax_strategies_category_rates_check",
  DROP CONSTRAINT "tax_strategies_rate_range_check",
  DROP CONSTRAINT "tax_strategies_draft_check",
  DROP CONSTRAINT "tax_strategies_scheduled_check",
  DROP CONSTRAINT "tax_strategies_cancelled_check",
  DROP CONSTRAINT "tax_strategies_cancelled_before_start_check",
  DROP CONSTRAINT "tax_strategies_never_backdated_check",
  DROP CONSTRAINT "tax_strategies_reasons_check",
  DROP COLUMN "status",
  DROP COLUMN "version",
  DROP COLUMN "category_rates_bps",
  DROP COLUMN "delivery_rate_bps",
  DROP COLUMN "commission_rate_bps",
  DROP COLUMN "default_rate_bps",
  DROP COLUMN "unnamed_category_rate_bps",
  DROP COLUMN "starts_at",
  DROP COLUMN "starts_now",
  DROP COLUMN "scheduled_at",
  DROP COLUMN "scheduled_by",
  DROP COLUMN "schedule_reason",
  DROP COLUMN "cancelled_at",
  DROP COLUMN "cancelled_by",
  DROP COLUMN "cancel_reason",
  ALTER COLUMN "kind" SET NOT NULL,
  ALTER COLUMN "config" SET NOT NULL;

COMMIT;
