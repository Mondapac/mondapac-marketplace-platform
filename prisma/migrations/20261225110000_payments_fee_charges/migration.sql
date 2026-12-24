-- Stripe's fees (net revenue PR 1.3; docs/design/domain/payments.md 2.1 and 4.10): one immutable
-- row per Stripe balance transaction that carries a fee, the queue of what is still to read, and
-- the place of the pass over past payments. No card or buyer data. New tables only.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "payments"."fee_charges" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "dispute_id" UUID,
    "amount_minor" BIGINT NOT NULL,
    "tax_minor" BIGINT,
    "currency" CHAR(3) NOT NULL,
    "provider_balance_txn_ref" TEXT NOT NULL,
    "provider_created_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fee_charges_pkey" PRIMARY KEY ("market_id","id"),
    CONSTRAINT "fee_charges_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
    CONSTRAINT "fee_charges_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
    CONSTRAINT "fee_charges_kind_check" CHECK ("kind" IN ('payment-processing', 'dispute')),
    CONSTRAINT "fee_charges_dispute_id_check" CHECK (("kind" = 'dispute') = ("dispute_id" IS NOT NULL)),
    CONSTRAINT "fee_charges_amount_minor_check" CHECK ("amount_minor" > 0),
    CONSTRAINT "fee_charges_tax_minor_check" CHECK ("tax_minor" BETWEEN 0 AND "amount_minor"),
    CONSTRAINT "fee_charges_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
    CONSTRAINT "fee_charges_provider_balance_txn_ref_check" CHECK ("provider_balance_txn_ref" ~ '^txn_[A-Za-z0-9_]{1,200}$')
);

-- CreateTable
CREATE TABLE "payments"."fee_reads" (
    "market_id" VARCHAR(8) NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "provider_ref" TEXT,
    "state" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "read_at" TIMESTAMPTZ(6),

    CONSTRAINT "fee_reads_pkey" PRIMARY KEY ("market_id","kind","subject_id"),
    CONSTRAINT "fee_reads_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
    CONSTRAINT "fee_reads_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
    CONSTRAINT "fee_reads_kind_check" CHECK ("kind" IN ('payment-processing', 'dispute')),
    CONSTRAINT "fee_reads_subject_id_check" CHECK ("kind" <> 'payment-processing' OR "subject_id" = "order_id"),
    CONSTRAINT "fee_reads_state_check" CHECK ("state" IN ('pending', 'read', 'failed')),
    -- Only a payment whose order never kept its PaymentIntent has none, and it can never be read.
    CONSTRAINT "fee_reads_provider_ref_check" CHECK (
        CASE
            WHEN "provider_ref" IS NULL THEN "state" = 'failed' AND "kind" = 'payment-processing'
            WHEN "kind" = 'dispute' THEN "provider_ref" ~ '^(dp|du)_[A-Za-z0-9_]{1,200}$'
            ELSE "provider_ref" ~ '^pi_[A-Za-z0-9_]{1,200}$'
        END
    ),
    CONSTRAINT "fee_reads_attempts_check" CHECK ("attempts" >= 0),
    CONSTRAINT "fee_reads_read_at_check" CHECK (("state" = 'read') = ("read_at" IS NOT NULL))
);

-- CreateTable
CREATE TABLE "payments"."fee_backfill" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "window_from" TIMESTAMPTZ(6),
    "window_to" TIMESTAMPTZ(6) NOT NULL,
    "after" UUID,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "fee_backfill_pkey" PRIMARY KEY ("market_id"),
    CONSTRAINT "fee_backfill_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
    CONSTRAINT "fee_backfill_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
    CONSTRAINT "fee_backfill_window_from_check" CHECK ("window_from" < "window_to")
);

-- CreateIndex
CREATE UNIQUE INDEX "fee_charges_market_id_provider_balance_txn_ref_key" ON "payments"."fee_charges"("market_id", "provider_balance_txn_ref");

-- CreateIndex
CREATE INDEX "fee_charges_market_id_order_id_idx" ON "payments"."fee_charges"("market_id", "order_id");

-- CreateIndex
CREATE INDEX "fee_reads_market_id_order_id_idx" ON "payments"."fee_reads"("market_id", "order_id");

-- The worker's queue (hand-written: Prisma has no partial index).
CREATE INDEX "fee_reads_market_id_next_attempt_at_due_idx" ON "payments"."fee_reads"("market_id", "next_attempt_at", "subject_id") WHERE "state" = 'pending';

-- AddForeignKey
ALTER TABLE "payments"."fee_charges" ADD CONSTRAINT "fee_charges_market_id_dispute_id_fkey" FOREIGN KEY ("market_id", "dispute_id") REFERENCES "payments"."disputes"("market_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Grants: a fee is written once and never changed; the queue and the pass only move on. No DELETE.
GRANT SELECT, INSERT ON "payments"."fee_charges" TO "mondapac_app";
GRANT SELECT, INSERT ON "payments"."fee_reads" TO "mondapac_app";
GRANT UPDATE ("state", "attempts", "next_attempt_at", "read_at") ON "payments"."fee_reads" TO "mondapac_app";
GRANT SELECT, INSERT ON "payments"."fee_backfill" TO "mondapac_app";
GRANT UPDATE ("window_from", "window_to", "after", "started_at", "updated_at", "finished_at") ON "payments"."fee_backfill" TO "mondapac_app";
