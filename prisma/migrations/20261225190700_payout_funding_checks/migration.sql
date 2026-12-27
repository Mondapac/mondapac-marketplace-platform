-- What the last payout run found about the platform's Stripe balance (accounting 1.1): one row per
-- Market and currency, overwritten by each run. A new table only.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "commission_payouts"."payout_funding_checks" (
    "market_id" VARCHAR(8) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "checked_at" TIMESTAMPTZ(6) NOT NULL,
    "outcome" TEXT NOT NULL,
    "available_minor" BIGINT,
    "pending_minor" BIGINT,
    "needed_minor" BIGINT NOT NULL,
    "waiting_minor" BIGINT NOT NULL,
    "waiting_count" INTEGER NOT NULL,
    "refused_at" TIMESTAMPTZ(6),
    "short_alerted_at" TIMESTAMPTZ(6),
    "unreadable_alerted_at" TIMESTAMPTZ(6),

    CONSTRAINT "payout_funding_checks_pkey" PRIMARY KEY ("market_id","currency")
);

-- Hand-written: scope and value checks. A balance may be below zero (refunds and disputes), and
-- "short" does not mean available < needed: Stripe may refuse what the balance seemed to cover.
ALTER TABLE "commission_payouts"."payout_funding_checks"
  ADD CONSTRAINT "payout_funding_checks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payout_funding_checks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payout_funding_checks_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "payout_funding_checks_outcome_check" CHECK ("outcome" IN ('enough', 'short', 'unreadable')),
  -- Unknown is null, never zero.
  ADD CONSTRAINT "payout_funding_checks_balance_check" CHECK (
    ("available_minor" IS NULL) = ("outcome" = 'unreadable')
    AND ("pending_minor" IS NULL) = ("outcome" = 'unreadable')),
  ADD CONSTRAINT "payout_funding_checks_waiting_check" CHECK (
    "waiting_count" >= 0 AND "waiting_minor" >= 0 AND "needed_minor" >= "waiting_minor"
    AND ("waiting_count" = 0) = ("waiting_minor" = 0)
    AND ("outcome" = 'unreadable' OR ("outcome" = 'short') = ("waiting_count" > 0)));

CREATE TRIGGER "payout_funding_checks_no_delete" BEFORE DELETE ON "commission_payouts"."payout_funding_checks"
  FOR EACH ROW EXECUTE FUNCTION "commission_payouts"."reject_mutation"();
CREATE TRIGGER "payout_funding_checks_no_truncate" BEFORE TRUNCATE ON "commission_payouts"."payout_funding_checks"
  FOR EACH STATEMENT EXECUTE FUNCTION "commission_payouts"."reject_mutation"();

-- Grants. The run inserts the row once and overwrites its own columns; no DELETE.
GRANT SELECT, INSERT, UPDATE ("checked_at", "outcome", "available_minor", "pending_minor", "needed_minor", "waiting_minor", "waiting_count", "refused_at", "short_alerted_at", "unreadable_alerted_at") ON TABLE "commission_payouts"."payout_funding_checks" TO "mondapac_app";
