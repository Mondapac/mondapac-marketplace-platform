-- Reverses 20261225197600_payments_payout_change_reports. Refused once a change was reported or an
-- account was closed (both are records), and while a disconnect event of Stripe waits.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "payments"."payout_account_change_reports", "payments"."payout_account_changes",
  "payments"."stripe_events" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "payments"."payout_account_change_reports") THEN
    RAISE EXCEPTION 'payments.payout_account_change_reports: changes were reported; this migration cannot be reversed';
  END IF;
  IF EXISTS (SELECT 1 FROM "payments"."payout_account_changes" WHERE "kind" = 'closed') THEN
    RAISE EXCEPTION 'payments.payout_account_changes: closed accounts were recorded; this migration cannot be reversed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "payments"."stripe_events"
    WHERE "type" = 'account.application.deauthorized' AND "processed_at" IS NULL
  ) THEN
    RAISE EXCEPTION 'payments.stripe_events holds account.application.deauthorized events that are not processed; let the worker process them before reversing this migration';
  END IF;
END; $$;

CREATE OR REPLACE FUNCTION "payments"."connected_accounts_guard_pause"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."cooling_off_until" IS NOT NULL AND (
       (NEW."cooling_off_until" IS NULL AND OLD."cooling_off_until" > now())
    OR (NEW."cooling_off_until" IS NOT NULL AND NEW."cooling_off_until" < OLD."cooling_off_until")
  ) THEN
    RAISE EXCEPTION 'payments.connected_accounts: cooling_off_until cannot move back'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."payouts_paused_until" IS NOT NULL AND (
       (NEW."payouts_paused_until" IS NULL AND OLD."payouts_paused_until" > now())
    OR (NEW."payouts_paused_until" IS NOT NULL AND NEW."payouts_paused_until" < OLD."payouts_paused_until")
  ) THEN
    RAISE EXCEPTION 'payments.connected_accounts: payouts_paused_until cannot move back'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

DELETE FROM "payments"."stripe_events" WHERE "type" = 'account.application.deauthorized';

ALTER TABLE "payments"."stripe_events"
  DROP CONSTRAINT "stripe_events_type_check",
  ADD CONSTRAINT "stripe_events_type_check" CHECK ("type" IN (
    'checkout.session.completed', 'checkout.session.expired',
    'checkout.session.async_payment_failed', 'account.updated', 'capability.updated',
    'balance_settings.updated',
    'account.external_account.created', 'account.external_account.updated',
    'account.external_account.deleted', 'charge.dispute.created', 'charge.dispute.updated',
    'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated', 'charge.dispute.closed',
    'transfer.created', 'transfer.reversed',
    'payment_intent.amount_capturable_updated', 'payment_intent.payment_failed',
    'payment_intent.canceled'));

ALTER TABLE "payments"."payout_account_changes"
  DROP CONSTRAINT "payout_account_changes_cooling_off_check",
  DROP CONSTRAINT "payout_account_changes_kind_check",
  ADD CONSTRAINT "payout_account_changes_kind_check" CHECK ("kind" IN ('initial', 'added', 'updated', 'removed')),
  ADD CONSTRAINT "payout_account_changes_cooling_off_check" CHECK (
    ("kind" = 'initial' AND "cooling_off_until" IS NULL)
    OR ("kind" <> 'initial' AND "cooling_off_until" IS NOT NULL AND "cooling_off_until" > "detected_at"));

DROP TABLE "payments"."payout_account_change_reports";
DROP FUNCTION "payments"."payout_account_change_reports_guard"();
DROP INDEX "payments"."payout_account_changes_market_id_id_seller_id_key";

COMMIT;
