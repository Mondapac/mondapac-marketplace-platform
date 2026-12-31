-- "This wasn't me" for a changed payout account, and accounts that Stripe closed (condition HP-2;
-- docs/design/domain/payments.md 4.6).
--   payments.payout_account_change_reports: who said a change was not theirs, and how it ended.
--   payments.payout_account_changes: the kind `closed`; it has no waiting period.
--   payments.stripe_events: `account.application.deauthorized` (Connect endpoint).
--   payments.connected_accounts_guard_pause(): a pause may end early only when its report was withdrawn
--   by the owner and settled by an admin.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
-- Both at once: a writer that has read one of them would otherwise wait for this migration and it for them.
LOCK TABLE "payments"."payout_account_changes", "payments"."stripe_events" IN ACCESS EXCLUSIVE MODE;

-- CreateIndex
CREATE UNIQUE INDEX "payout_account_changes_market_id_id_seller_id_key" ON "payments"."payout_account_changes"("market_id", "id", "seller_id");

-- CreateTable
CREATE TABLE "payments"."payout_account_change_reports" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "change_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "reported_by_account_id" UUID NOT NULL,
    "reported_at" TIMESTAMPTZ(6) NOT NULL,
    "owner_withdrawn_by_account_id" UUID,
    "owner_withdrawn_at" TIMESTAMPTZ(6),
    "pause_ended_at" TIMESTAMPTZ(6),
    "resolved_by_account_id" UUID,
    "resolution_code" TEXT,
    "resolved_at" TIMESTAMPTZ(6),

    CONSTRAINT "payout_account_change_reports_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payout_account_change_reports_market_id_change_id_seller_id_key" ON "payments"."payout_account_change_reports"("market_id", "change_id", "seller_id", "channel");

-- AddForeignKey
ALTER TABLE "payments"."payout_account_change_reports" ADD CONSTRAINT "payout_account_change_reports_market_id_change_id_seller_i_fkey" FOREIGN KEY ("market_id", "change_id", "seller_id") REFERENCES "payments"."payout_account_changes"("market_id", "id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
ALTER TABLE "payments"."payout_account_change_reports"
  ADD CONSTRAINT "payout_account_change_reports_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payout_account_change_reports_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payout_account_change_reports_channel_check" CHECK ("channel" IN ('seller-panel', 'support')),
  ADD CONSTRAINT "payout_account_change_reports_withdrawal_check" CHECK (
    num_nulls("owner_withdrawn_at", "owner_withdrawn_by_account_id") IN (0, 2)
    AND ("owner_withdrawn_at" IS NULL OR "owner_withdrawn_at" >= "reported_at")
    AND ("owner_withdrawn_at" IS NULL OR "resolved_at" IS NULL OR "owner_withdrawn_at" <= "resolved_at")),
  ADD CONSTRAINT "payout_account_change_reports_resolution_check" CHECK (
    num_nulls("resolved_by_account_id", "resolution_code", "resolved_at") IN (0, 3)
    AND ("resolution_code" IS NULL OR "resolution_code" IN ('owner-confirmed', 'account-closed'))
    AND ("resolved_at" IS NULL OR "resolved_at" >= "reported_at")),
  -- One admin who took a phone call cannot end the pause: the owner has to withdraw first.
  ADD CONSTRAINT "payout_account_change_reports_owner_confirmed_check" CHECK (
    "resolution_code" IS DISTINCT FROM 'owner-confirmed' OR "owner_withdrawn_at" IS NOT NULL),
  -- Support reports because somebody else may hold the panel: a word from the panel ends nothing.
  ADD CONSTRAINT "payout_account_change_reports_support_resolution_check" CHECK (
    "channel" <> 'support' OR "resolution_code" IS DISTINCT FROM 'owner-confirmed');

-- The open reports: a transfer, the panels and the end of a pause ask by seller.
CREATE INDEX "payout_account_change_reports_market_id_seller_id_open_idx"
  ON "payments"."payout_account_change_reports" ("market_id", "seller_id")
  WHERE "resolved_at" IS NULL;

-- Each step is written once, and nothing moves after the resolution.
CREATE FUNCTION "payments"."payout_account_change_reports_guard"() RETURNS trigger LANGUAGE plpgsql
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

CREATE TRIGGER "payout_account_change_reports_guard" BEFORE UPDATE ON "payments"."payout_account_change_reports"
  FOR EACH ROW EXECUTE FUNCTION "payments"."payout_account_change_reports_guard"();

GRANT SELECT, INSERT ON TABLE "payments"."payout_account_change_reports" TO "mondapac_app";
GRANT UPDATE ("owner_withdrawn_at", "owner_withdrawn_by_account_id", "pause_ended_at",
    "resolved_at", "resolved_by_account_id", "resolution_code")
  ON TABLE "payments"."payout_account_change_reports" TO "mondapac_app";

ALTER TABLE "payments"."payout_account_changes"
  DROP CONSTRAINT "payout_account_changes_kind_check",
  DROP CONSTRAINT "payout_account_changes_cooling_off_check",
  ADD CONSTRAINT "payout_account_changes_kind_check" CHECK (
    "kind" IN ('initial', 'added', 'updated', 'removed', 'closed')),
  -- The first destination and a closed account have no waiting period; every other change has one.
  ADD CONSTRAINT "payout_account_changes_cooling_off_check" CHECK (
    ("kind" IN ('initial', 'closed') AND "cooling_off_until" IS NULL)
    OR ("kind" NOT IN ('initial', 'closed') AND "cooling_off_until" IS NOT NULL
      AND "cooling_off_until" > "detected_at"));

ALTER TABLE "payments"."stripe_events"
  DROP CONSTRAINT "stripe_events_type_check",
  ADD CONSTRAINT "stripe_events_type_check" CHECK ("type" IN (
    'checkout.session.completed', 'checkout.session.expired',
    'checkout.session.async_payment_failed', 'account.updated', 'capability.updated',
    'balance_settings.updated', 'account.application.deauthorized',
    'account.external_account.created', 'account.external_account.updated',
    'account.external_account.deleted', 'charge.dispute.created', 'charge.dispute.updated',
    'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated', 'charge.dispute.closed',
    'transfer.created', 'transfer.reversed',
    'payment_intent.amount_capturable_updated', 'payment_intent.payment_failed',
    'payment_intent.canceled'));

-- As before, the waiting period and the pause only move forward, with one way back for the pause: it
-- was set by a report (the change's instant and 14 days), the owner withdrew it, an admin settled it,
-- and no other report of the seller is open. Even then never before the end of the waiting period.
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
    OR (NEW."payouts_paused_until" IS NOT NULL AND NEW."payouts_paused_until" < OLD."payouts_paused_until"
      AND NOT (
        (NEW."cooling_off_until" IS NULL OR NEW."payouts_paused_until" >= NEW."cooling_off_until")
        AND EXISTS (
          SELECT 1 FROM "payments"."payout_account_change_reports" r
          JOIN "payments"."payout_account_changes" c
            ON c."market_id" = r."market_id" AND c."id" = r."change_id"
          WHERE r."market_id" = OLD."market_id" AND r."seller_id" = OLD."seller_id"
            AND r."resolution_code" = 'owner-confirmed'
            AND c."detected_at" + interval '336 hours' = OLD."payouts_paused_until")
        AND NOT EXISTS (
          SELECT 1 FROM "payments"."payout_account_change_reports" r
          WHERE r."market_id" = OLD."market_id" AND r."seller_id" = OLD."seller_id"
            AND r."resolved_at" IS NULL)))
  ) THEN
    RAISE EXCEPTION 'payments.connected_accounts: payouts_paused_until cannot move back'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

COMMIT;
