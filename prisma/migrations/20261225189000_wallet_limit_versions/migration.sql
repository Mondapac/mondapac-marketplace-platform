-- The wallet's numbers as admin settings (commission and money settings, PR 6): the most a customer may
-- hold, the expiry of promo credit, the two caps of an admin's credit, the days of a request and of
-- "expiring soon", and the confirmation limit at checkout.
--   wallet.limit_versions: one row per change, with its start. No row of a setting: the Market file value.
--   wallet.limit_locks: the row every change locks first.
-- Two new, empty tables: no backfill and no lock on an existing one. Every number stays what it is.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "wallet"."limit_versions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "setting" VARCHAR(32) NOT NULL,
    "amount" BIGINT NOT NULL,
    "supersedes_id" UUID,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "requested_by" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "approved_at" TIMESTAMPTZ(6),
    "approved_by" UUID,
    "starts_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "limit_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet"."limit_locks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "touched_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "limit_locks_pkey" PRIMARY KEY ("market_id")
);

-- CreateIndex
CREATE INDEX "limit_versions_market_id_setting_starts_at_idx" ON "wallet"."limit_versions"("market_id", "setting", "starts_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "limit_versions_market_id_setting_id_key" ON "wallet"."limit_versions"("market_id", "setting", "id");

-- AddForeignKey
ALTER TABLE "wallet"."limit_versions" ADD CONSTRAINT "limit_versions_market_id_setting_supersedes_id_fkey" FOREIGN KEY ("market_id", "setting", "supersedes_id") REFERENCES "wallet"."limit_versions"("market_id", "setting", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: the uncancelled versions of a setting are one chain, so one change waits at a time and
-- two first changes cannot both be stored.
CREATE UNIQUE INDEX "limit_versions_one_successor_key" ON "wallet"."limit_versions"
  ("market_id", "setting", "supersedes_id") NULLS NOT DISTINCT WHERE "cancelled_at" IS NULL;

-- Hand-written: the hard bounds of every setting (domain/wallet-limits.ts has the same), and the shape.
ALTER TABLE "wallet"."limit_versions"
  ADD CONSTRAINT "limit_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "limit_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "limit_versions_amount_check" CHECK (COALESCE(CASE "setting"
    WHEN 'balance-cap' THEN "amount" BETWEEN 1 AND 200000
    WHEN 'promo-expiry-months' THEN "amount" BETWEEN 3 AND 60
    WHEN 'admin-issue-cap' THEN "amount" BETWEEN 0 AND 50000
    WHEN 'admin-daily-cap' THEN "amount" BETWEEN 0 AND 200000
    WHEN 'request-expiry-days' THEN "amount" BETWEEN 1 AND 30
    WHEN 'expiring-soon-days' THEN "amount" BETWEEN 1 AND 90
    WHEN 'spend-confirm-above' THEN "amount" BETWEEN 0 AND 100000
  END, false)),
  ADD CONSTRAINT "limit_versions_reason_check" CHECK (
    char_length("reason") BETWEEN 10 AND 500 AND char_length("cancel_reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "limit_versions_approved_check" CHECK (
    ("approved_at" IS NULL) = ("approved_by" IS NULL)
    AND ("approved_at" IS NULL OR ("setting" IN ('admin-issue-cap', 'admin-daily-cap')
      AND "approved_by" <> "requested_by" AND "approved_at" >= "requested_at"
      AND "starts_at" IS NOT NULL AND "starts_at" >= "approved_at" + interval '72 hours'))),
  ADD CONSTRAINT "limit_versions_waiting_check" CHECK (
    "starts_at" IS NOT NULL OR "setting" IN ('admin-issue-cap', 'admin-daily-cap')),
  ADD CONSTRAINT "limit_versions_never_backdated_check" CHECK ("starts_at" >= "requested_at"),
  ADD CONSTRAINT "limit_versions_cancelled_check" CHECK (
    ("cancelled_at" IS NULL) = ("cancelled_by" IS NULL)
    AND ("cancelled_at" IS NULL) = ("cancel_reason" IS NULL)),
  ADD CONSTRAINT "limit_versions_cancelled_before_start_check" CHECK (
    "cancelled_at" >= "requested_at" AND "cancelled_at" < "starts_at");

ALTER TABLE "wallet"."limit_locks"
  ADD CONSTRAINT "limit_locks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "limit_locks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Hand-written: what may happen to a version, for every role. A new one follows a version that has
-- started, and a raise waits 72 hours, the staff caps for a second admin too. The first change of a
-- setting has nothing here to compare with (its value before is the Market file's), so that rule is the
-- application's alone for it. "Now" is the clock of the node: up to five minutes behind the database's,
-- and ahead no more than the minute in which nothing is cancelled.
CREATE FUNCTION "wallet"."guard_limit_version"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  previous "wallet"."limit_versions"%ROWTYPE;
  approving constant text[] := ARRAY['approved_at', 'approved_by', 'starts_at'];
  cancelling constant text[] := ARRAY['cancelled_at', 'cancelled_by', 'cancel_reason'];
  allowed text[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."approved_at" IS NOT NULL OR NEW."cancelled_at" IS NOT NULL THEN
      RAISE EXCEPTION 'wallet.limit_versions: a version is born undecided' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."requested_at" NOT BETWEEN clock_timestamp() - interval '5 minutes'
      AND clock_timestamp() + interval '1 minute' THEN
      RAISE EXCEPTION 'wallet.limit_versions: a version is asked for now' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."supersedes_id" IS NOT NULL THEN
      SELECT * INTO previous FROM "wallet"."limit_versions" v
       WHERE v."market_id" = NEW."market_id" AND v."setting" = NEW."setting" AND v."id" = NEW."supersedes_id";
      IF previous."cancelled_at" IS NOT NULL OR previous."starts_at" IS NULL
        OR previous."starts_at" > NEW."requested_at" THEN
        RAISE EXCEPTION 'wallet.limit_versions: a version follows one that has started'
          USING ERRCODE = 'restrict_violation';
      END IF;
      IF (NEW."amount" > previous."amount"
          AND NEW."setting" IN ('balance-cap', 'spend-confirm-above', 'admin-issue-cap', 'admin-daily-cap'))
        OR (NEW."amount" <> previous."amount" AND NEW."setting" = 'promo-expiry-months') THEN
        IF NEW."setting" IN ('admin-issue-cap', 'admin-daily-cap') AND NEW."starts_at" IS NOT NULL THEN
          RAISE EXCEPTION 'wallet.limit_versions: a raise of a staff cap waits for a second admin'
            USING ERRCODE = 'restrict_violation';
        END IF;
        IF NEW."starts_at" < NEW."requested_at" + interval '72 hours' THEN
          RAISE EXCEPTION 'wallet.limit_versions: this change starts 72 hours after it is asked for'
            USING ERRCODE = 'restrict_violation';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  allowed := CASE
    WHEN OLD."cancelled_at" IS NOT NULL THEN NULL
    WHEN NEW."cancelled_at" IS NOT NULL
      AND (OLD."starts_at" IS NULL OR OLD."starts_at" > clock_timestamp() + interval '1 minute') THEN cancelling
    WHEN OLD."starts_at" IS NULL AND NEW."approved_at" BETWEEN clock_timestamp() - interval '5 minutes'
      AND clock_timestamp() + interval '1 minute' THEN approving
  END;
  IF allowed IS NULL OR to_jsonb(NEW) - allowed <> to_jsonb(OLD) - allowed THEN
    RAISE EXCEPTION 'wallet.limit_versions: a version is only approved, or cancelled before its start'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "limit_versions_guard" BEFORE INSERT OR UPDATE ON "wallet"."limit_versions"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."guard_limit_version"();
CREATE TRIGGER "limit_versions_no_delete" BEFORE DELETE ON "wallet"."limit_versions"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."reject_mutation"();
CREATE TRIGGER "limit_versions_no_truncate" BEFORE TRUNCATE ON "wallet"."limit_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "wallet"."reject_mutation"();
CREATE TRIGGER "limit_locks_no_delete" BEFORE DELETE ON "wallet"."limit_locks"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."reject_mutation"();
CREATE TRIGGER "limit_locks_no_truncate" BEFORE TRUNCATE ON "wallet"."limit_locks"
  FOR EACH STATEMENT EXECUTE FUNCTION "wallet"."reject_mutation"();

-- Grants (database-designer). A trigger function gets none (platform.md 10.2).
GRANT SELECT, INSERT, UPDATE ("approved_at", "approved_by", "starts_at", "cancelled_at", "cancelled_by", "cancel_reason")
  ON TABLE "wallet"."limit_versions" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("touched_at") ON TABLE "wallet"."limit_locks" TO "mondapac_app";

COMMIT;
