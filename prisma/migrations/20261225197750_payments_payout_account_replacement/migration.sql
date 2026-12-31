-- A closed payout account and the one that replaces it (condition HP-3; docs/design/domain/payments.md 4.17).
--   payments.connected_accounts: which account of the seller this is, when it was closed, and whether
--     the first bank account of a replacement is still to be seen.
--   payments.closed_connected_accounts: the closed accounts that were replaced; never used again.
--   payments.payout_account_changes: the kind `replaced`; it has a waiting period.
--   payments.payout_account_change_reports: the notice two days before the pause ends, once.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "payments"."connected_accounts", "payments"."payout_account_changes",
  "payments"."payout_account_change_reports" IN ACCESS EXCLUSIVE MODE;

ALTER TABLE "payments"."connected_accounts"
  ADD COLUMN "account_seq" SMALLINT NOT NULL DEFAULT 1,
  ADD COLUMN "closed_at" TIMESTAMPTZ(6),
  ADD COLUMN "first_bank_pending" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "payments"."payout_account_change_reports" ADD COLUMN "pause_ending_noted_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "payments"."closed_connected_accounts" (
    "market_id" VARCHAR(8) NOT NULL,
    "seller_id" UUID NOT NULL,
    "account_seq" SMALLINT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_ref" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_at" TIMESTAMPTZ(6) NOT NULL,
    "replaced_at" TIMESTAMPTZ(6) NOT NULL,
    "replaced_by_account_id" UUID NOT NULL,

    CONSTRAINT "closed_connected_accounts_pkey" PRIMARY KEY ("market_id","seller_id","account_seq")
);

-- CreateIndex
CREATE UNIQUE INDEX "closed_connected_accounts_market_id_account_ref_key" ON "payments"."closed_connected_accounts"("market_id", "account_ref");

-- AddForeignKey
ALTER TABLE "payments"."closed_connected_accounts" ADD CONSTRAINT "closed_connected_accounts_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "payments"."connected_accounts"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
ALTER TABLE "payments"."connected_accounts"
  ADD CONSTRAINT "connected_accounts_account_seq_check" CHECK ("account_seq" >= 1),
  ADD CONSTRAINT "connected_accounts_closed_check" CHECK ("closed_at" IS NULL OR "status" = 'rejected'),
  ADD CONSTRAINT "connected_accounts_first_bank_check" CHECK (NOT "first_bank_pending" OR "account_seq" > 1);

ALTER TABLE "payments"."closed_connected_accounts"
  ADD CONSTRAINT "closed_connected_accounts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "closed_connected_accounts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "closed_connected_accounts_account_ref_check" CHECK ("account_ref" ~ '^acct_[A-Za-z0-9_]{1,200}$'),
  ADD CONSTRAINT "closed_connected_accounts_account_seq_check" CHECK ("account_seq" >= 1),
  ADD CONSTRAINT "closed_connected_accounts_times_check" CHECK ("replaced_at" >= "closed_at");

ALTER TABLE "payments"."payout_account_changes"
  DROP CONSTRAINT "payout_account_changes_kind_check",
  ADD CONSTRAINT "payout_account_changes_kind_check" CHECK (
    "kind" IN ('initial', 'added', 'updated', 'removed', 'closed', 'replaced'));

-- An account at Stripe is named once and is final when it is closed. The one way on is a replacement:
-- the closed account is kept in closed_connected_accounts, nobody waits for an answer to a report, and
-- the row starts again with the next number and its first bank account still to be seen.
CREATE FUNCTION "payments"."connected_accounts_guard_replacement"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."account_seq" <> OLD."account_seq" THEN
    IF NEW."account_seq" <> OLD."account_seq" + 1
      OR OLD."closed_at" IS NULL
      OR NEW."account_ref" IS NOT NULL
      OR NEW."status" <> 'not-started'
      OR NEW."closed_at" IS NOT NULL
      OR NEW."external_account_hmac" IS NOT NULL
      OR NOT NEW."first_bank_pending"
      OR NOT EXISTS (
        SELECT 1 FROM "payments"."closed_connected_accounts" c
        WHERE c."market_id" = OLD."market_id" AND c."seller_id" = OLD."seller_id"
          AND c."account_seq" = OLD."account_seq" AND c."account_ref" = OLD."account_ref")
      OR EXISTS (
        SELECT 1 FROM "payments"."payout_account_change_reports" r
        WHERE r."market_id" = OLD."market_id" AND r."seller_id" = OLD."seller_id"
          AND r."resolved_at" IS NULL)
    THEN
      RAISE EXCEPTION 'payments.connected_accounts: only a closed account without an open report is replaced'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (OLD."account_ref" IS NOT NULL AND NEW."account_ref" IS DISTINCT FROM OLD."account_ref")
    OR (OLD."closed_at" IS NOT NULL AND NEW."closed_at" IS DISTINCT FROM OLD."closed_at")
    OR (OLD."status" = 'rejected' AND NEW."status" <> 'rejected')
    OR NEW."created_at" <> OLD."created_at"
    OR (NEW."first_bank_pending" AND NOT OLD."first_bank_pending")
  THEN
    RAISE EXCEPTION 'payments.connected_accounts: an account changes only through a replacement'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- The first bank account of a replacement is seen only together with its hash and its waiting period.
  IF OLD."first_bank_pending" AND NOT NEW."first_bank_pending"
    AND (NEW."last_change_id" IS NOT DISTINCT FROM OLD."last_change_id"
      OR NEW."cooling_off_until" IS NULL
      OR NEW."external_account_hmac" IS NULL)
  THEN
    RAISE EXCEPTION 'payments.connected_accounts: a replacement starts with a waiting period'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."account_ref" IS NULL AND NEW."account_ref" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "payments"."closed_connected_accounts" c
    WHERE c."market_id" = NEW."market_id" AND c."account_ref" = NEW."account_ref")
  THEN
    RAISE EXCEPTION 'payments.connected_accounts: a replaced account is never used again'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "connected_accounts_guard_replacement" BEFORE UPDATE ON "payments"."connected_accounts"
  FOR EACH ROW EXECUTE FUNCTION "payments"."connected_accounts_guard_replacement"();

-- As before, with the notice before the end of the pause: each step is written once.
CREATE OR REPLACE FUNCTION "payments"."payout_account_change_reports_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."resolved_at" IS NOT NULL
    OR (OLD."owner_withdrawn_at" IS NOT NULL AND (
         NEW."owner_withdrawn_at" IS DISTINCT FROM OLD."owner_withdrawn_at"
      OR NEW."owner_withdrawn_by_account_id" IS DISTINCT FROM OLD."owner_withdrawn_by_account_id"))
    OR (OLD."pause_ended_at" IS NOT NULL AND NEW."pause_ended_at" IS DISTINCT FROM OLD."pause_ended_at")
    OR (OLD."pause_ending_noted_at" IS NOT NULL
      AND NEW."pause_ending_noted_at" IS DISTINCT FROM OLD."pause_ending_noted_at")
  THEN
    RAISE EXCEPTION 'payments.payout_account_change_reports: a step is written once'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

GRANT SELECT, INSERT ON TABLE "payments"."closed_connected_accounts" TO "mondapac_app";
GRANT UPDATE ("account_seq", "closed_at", "first_bank_pending", "created_at")
  ON TABLE "payments"."connected_accounts" TO "mondapac_app";
GRANT UPDATE ("pause_ending_noted_at") ON TABLE "payments"."payout_account_change_reports" TO "mondapac_app";

COMMIT;
