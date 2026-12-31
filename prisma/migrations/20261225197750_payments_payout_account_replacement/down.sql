-- Reverses 20261225197750_payments_payout_account_replacement. Refused once an account was replaced:
-- the closed account and the waiting period of its successor are records. An account that was closed and
-- not yet replaced loses `closed_at` (its change row `closed` and its status stay; Check now finds it
-- again), and a report loses the time of its notice before the pause ends.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "payments"."connected_accounts", "payments"."payout_account_changes",
  "payments"."payout_account_change_reports", "payments"."closed_connected_accounts" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "payments"."closed_connected_accounts")
    OR EXISTS (SELECT 1 FROM "payments"."payout_account_changes" WHERE "kind" = 'replaced') THEN
    RAISE EXCEPTION 'payments.closed_connected_accounts: accounts were replaced; this migration cannot be reversed';
  END IF;
END; $$;

DROP TRIGGER "connected_accounts_guard_replacement" ON "payments"."connected_accounts";
DROP FUNCTION "payments"."connected_accounts_guard_replacement"();

CREATE OR REPLACE FUNCTION "payments"."payout_account_change_reports_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."resolved_at" IS NOT NULL
    OR (OLD."owner_withdrawn_at" IS NOT NULL AND (
         NEW."owner_withdrawn_at" IS DISTINCT FROM OLD."owner_withdrawn_at"
      OR NEW."owner_withdrawn_by_account_id" IS DISTINCT FROM OLD."owner_withdrawn_by_account_id"))
    OR (OLD."pause_ended_at" IS NOT NULL AND NEW."pause_ended_at" IS DISTINCT FROM OLD."pause_ended_at")
  THEN
    RAISE EXCEPTION 'payments.payout_account_change_reports: a step is written once'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

ALTER TABLE "payments"."payout_account_changes"
  DROP CONSTRAINT "payout_account_changes_kind_check",
  ADD CONSTRAINT "payout_account_changes_kind_check" CHECK (
    "kind" IN ('initial', 'added', 'updated', 'removed', 'closed'));

DROP TABLE "payments"."closed_connected_accounts";
ALTER TABLE "payments"."payout_account_change_reports" DROP COLUMN "pause_ending_noted_at";
REVOKE UPDATE ("created_at") ON TABLE "payments"."connected_accounts" FROM "mondapac_app";
ALTER TABLE "payments"."connected_accounts"
  DROP COLUMN "account_seq",
  DROP COLUMN "closed_at",
  DROP COLUMN "first_bank_pending";

COMMIT;
