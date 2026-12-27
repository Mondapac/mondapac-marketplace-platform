-- The limits of promotions, rewards and coupons become settings (commission, payouts and money settings,
-- PR 7): one row is one dated change of one limit. No row: the value of the Market file, so nothing
-- changes with this migration. Two new, empty tables (src/platform/dated-limits holds the shared rules);
-- a new limit replaces the amount and the direction CHECK.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hand-written: Prisma sends the statements of a file one by one, so all or nothing is said here.
BEGIN;

-- CreateTable
CREATE TABLE "promotions"."limit_versions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "setting" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "amount_before" BIGINT NOT NULL,
    "supersedes_id" UUID,
    "reason" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "requested_by" UUID NOT NULL,
    "needs_approval" BOOLEAN NOT NULL,
    "approved_at" TIMESTAMPTZ(6),
    "approved_by" UUID,
    "starts_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "limit_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotions"."limit_locks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "touched_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "limit_locks_pkey" PRIMARY KEY ("market_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "limit_versions_market_id_setting_id_key" ON "promotions"."limit_versions"("market_id", "setting", "id");

-- CreateIndex
CREATE INDEX "limit_versions_market_id_requested_at_id_idx" ON "promotions"."limit_versions"("market_id", "requested_at" DESC, "id" DESC);

-- AddForeignKey
ALTER TABLE "promotions"."limit_versions" ADD CONSTRAINT "limit_versions_market_id_setting_supersedes_id_fkey" FOREIGN KEY ("market_id", "setting", "supersedes_id") REFERENCES "promotions"."limit_versions"("market_id", "setting", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: value CHECKs. The amounts are the hard limits of the module's code (minor units, basis
-- points, days or friends), and the 72 hours are LIMIT_WAIT_HOURS.
ALTER TABLE "promotions"."limit_versions"
  ADD CONSTRAINT "limit_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "limit_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "limit_versions_amount_check" CHECK (
    CASE "setting"
      WHEN 'line-discount-cap' THEN "amount" BETWEEN 1000 AND 9000
      WHEN 'seller-max-discount' THEN "amount" BETWEEN 500 AND 9000
      WHEN 'approval-above-discount' THEN "amount" BETWEEN 500 AND 9000
      WHEN 'new-seller-days' THEN "amount" BETWEEN 7 AND 365
      WHEN 'referral-max-reward' THEN "amount" BETWEEN 100 AND 10000
      WHEN 'referral-max-friends' THEN "amount" BETWEEN 1 AND 100
      WHEN 'referral-days' THEN "amount" BETWEEN 1 AND 90
      WHEN 'payment-fee-rate' THEN "amount" BETWEEN 0 AND 1000
      WHEN 'payment-fee-fixed' THEN "amount" BETWEEN 0 AND 500
      WHEN 'cashback-max-rate' THEN "amount" BETWEEN 100 AND 3000
      WHEN 'cashback-max-amount' THEN "amount" BETWEEN 100 AND 20000
      WHEN 'cashback-seller-min-rate' THEN "amount" BETWEEN 0 AND 1000
      WHEN 'apology-per-order' THEN "amount" BETWEEN 0 AND 10000
      WHEN 'staff-month' THEN "amount" BETWEEN 0 AND 100000
      WHEN 'gift-per-customer-month' THEN "amount" BETWEEN 0 AND 10000
      ELSE false
    END),
  ADD CONSTRAINT "limit_versions_approval_check" CHECK (
    ("approved_at" IS NULL) = ("approved_by" IS NULL)
    AND ("needs_approval" OR "approved_at" IS NULL)
    AND ("starts_at" IS NULL) = ("needs_approval" AND "approved_at" IS NULL)
    AND "approved_by" <> "requested_by" AND "approved_at" >= "requested_at"),
  -- The risky direction of each limit waits, and what an admin gives alone goes up only with a second one.
  ADD CONSTRAINT "limit_versions_direction_check" CHECK (
    "amount" <> "amount_before" AND "amount_before" >= 0
    AND CASE
      WHEN "setting" IN ('apology-per-order', 'staff-month', 'gift-per-customer-month') THEN
        "needs_approval" = ("amount" > "amount_before")
      WHEN "needs_approval" THEN false
      WHEN "setting" = 'cashback-seller-min-rate' THEN true
      WHEN "setting" IN ('new-seller-days', 'payment-fee-rate', 'payment-fee-fixed') THEN
        "amount" > "amount_before" OR "starts_at" > "requested_at"
      ELSE "amount" < "amount_before" OR "starts_at" > "requested_at"
    END),
  ADD CONSTRAINT "limit_versions_wait_check" CHECK (
    CASE WHEN "approved_at" IS NOT NULL THEN "starts_at" - "approved_at" >= interval '72 hours'
      ELSE "starts_at" = "requested_at" OR "starts_at" - "requested_at" >= interval '72 hours'
    END),
  ADD CONSTRAINT "limit_versions_cancelled_check" CHECK (
    ("cancelled_at" IS NULL) = ("cancelled_by" IS NULL)
    AND ("cancelled_at" IS NULL) = ("cancel_reason" IS NULL)
    AND "cancelled_at" >= "requested_at" AND "cancelled_at" < "starts_at"),
  ADD CONSTRAINT "limit_versions_reasons_check" CHECK (
    char_length("reason") BETWEEN 10 AND 500 AND char_length("cancel_reason") BETWEEN 10 AND 500);

ALTER TABLE "promotions"."limit_locks"
  ADD CONSTRAINT "limit_locks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "limit_locks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Hand-written: the changes of a limit that are not cancelled are one chain, so one change waits at
-- most. The index also finds the rows of every read of the limits in force.
CREATE UNIQUE INDEX "limit_versions_chain_key" ON "promotions"."limit_versions" ("market_id", "setting", "supersedes_id")
  NULLS NOT DISTINCT WHERE "cancelled_at" IS NULL;

-- Hand-written: what may happen to a change, for every role, the owner included. The clock of the
-- database is asked too: "now" is the clock of the node, up to five minutes behind and a minute ahead,
-- and nothing is cancelled in the last minute before its start, because a decision commits a little
-- after it was checked. The change that a new one follows must have started, must not be cancelled and
-- has the amount the new one replaces. For the first change of a limit that amount is the Market file's,
-- which only the application knows.
CREATE FUNCTION "promotions"."guard_limit_version"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  approving constant text[] := ARRAY['approved_at', 'approved_by', 'starts_at'];
  cancelling constant text[] := ARRAY['cancelled_at', 'cancelled_by', 'cancel_reason'];
  earliest constant timestamptz := clock_timestamp() - interval '5 minutes';
  latest constant timestamptz := clock_timestamp() + interval '1 minute';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."approved_at" IS NULL AND NEW."cancelled_at" IS NULL
      AND NEW."requested_at" BETWEEN earliest AND latest
      AND (NEW."supersedes_id" IS NULL OR EXISTS (
        SELECT 1 FROM "promotions"."limit_versions" AS v
        WHERE v."market_id" = NEW."market_id" AND v."setting" = NEW."setting" AND v."id" = NEW."supersedes_id"
          AND v."amount" = NEW."amount_before" AND v."cancelled_at" IS NULL AND v."starts_at" <= latest)) THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD."cancelled_at" IS NULL THEN
    IF OLD."starts_at" IS NULL AND NEW."approved_at" BETWEEN earliest AND latest
      AND to_jsonb(NEW) - approving = to_jsonb(OLD) - approving THEN
      RETURN NEW;
    END IF;
    IF (OLD."starts_at" IS NULL OR OLD."starts_at" > latest) AND NEW."cancelled_at" BETWEEN earliest AND latest
      AND to_jsonb(NEW) - cancelling = to_jsonb(OLD) - cancelling THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'promotions.limit_versions: this % is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
END; $$;

CREATE FUNCTION "promotions"."reject_limit_truncate"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'promotions.%: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "limit_versions_guard" BEFORE INSERT OR UPDATE OR DELETE ON "promotions"."limit_versions"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."guard_limit_version"();
CREATE TRIGGER "limit_versions_no_truncate" BEFORE TRUNCATE ON "promotions"."limit_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_limit_truncate"();

-- Grants (database-designer). A trigger function gets none (platform.md 10.2).
GRANT SELECT, INSERT, UPDATE ("approved_at", "approved_by", "starts_at", "cancelled_at", "cancelled_by", "cancel_reason")
  ON TABLE "promotions"."limit_versions" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("touched_at") ON TABLE "promotions"."limit_locks" TO "mondapac_app";

COMMIT;
