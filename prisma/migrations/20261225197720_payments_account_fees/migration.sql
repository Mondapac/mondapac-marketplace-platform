-- Stripe's fees that belong to no payment and no dispute (docs/design/domain/payments.md 4.10): one
-- immutable row per balance transaction of the platform account that is a bill of Stripe's own, and
-- how far the list was read. No card or buyer data. New tables only.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "payments"."account_fees" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "tax_minor" BIGINT,
    "currency" CHAR(3) NOT NULL,
    "provider_balance_txn_ref" TEXT NOT NULL,
    "provider_created_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "account_fees_pkey" PRIMARY KEY ("market_id","id"),
    CONSTRAINT "account_fees_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
    CONSTRAINT "account_fees_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
    CONSTRAINT "account_fees_kind_check" CHECK ("kind" IN ('connect', 'currency-conversion', 'dispute-countered', 'other', 'smart-disputes', 'tax')),
    -- Below zero: Stripe gave a fee back.
    CONSTRAINT "account_fees_amount_minor_check" CHECK ("amount_minor" <> 0),
    CONSTRAINT "account_fees_tax_minor_check" CHECK (
        CASE WHEN "amount_minor" > 0 THEN "tax_minor" BETWEEN 0 AND "amount_minor"
             ELSE "tax_minor" BETWEEN "amount_minor" AND 0 END
    ),
    CONSTRAINT "account_fees_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
    CONSTRAINT "account_fees_provider_balance_txn_ref_check" CHECK ("provider_balance_txn_ref" ~ '^txn_[A-Za-z0-9_]{1,200}$')
);

-- CreateTable
CREATE TABLE "payments"."account_fee_reads" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "read_to" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "account_fee_reads_pkey" PRIMARY KEY ("market_id"),
    CONSTRAINT "account_fee_reads_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
    CONSTRAINT "account_fee_reads_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$')
);

-- One bill is one row in all Markets: Markets of one currency share a Stripe balance, and the first
-- one that reads the bill keeps it (hand-written and partial, so Prisma leaves it alone).
CREATE UNIQUE INDEX "account_fees_provider_balance_txn_ref_key" ON "payments"."account_fees"("provider_balance_txn_ref") WHERE "provider_balance_txn_ref" <> '';

-- CreateIndex
CREATE INDEX "account_fees_market_id_provider_created_at_idx" ON "payments"."account_fees"("market_id", "provider_created_at");

-- Grants: a fee is written once and never changed; the place of the reader only moves on. No DELETE.
GRANT SELECT, INSERT ON "payments"."account_fees" TO "mondapac_app";
GRANT SELECT, INSERT ON "payments"."account_fee_reads" TO "mondapac_app";
GRANT UPDATE ("read_to", "updated_at") ON "payments"."account_fee_reads" TO "mondapac_app";
