-- Tax section PR 2.2: what Analytics > Tax needs of Mondapac's own indirect tax. Nullable columns
-- on three fact tables (no default, so no row is rewritten), one new, empty table, and three new
-- passes of the backfills. A row written before, or by a node of the release before, keeps null until
-- its pass has read it again: null is "not read", never 0.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- One transaction: Prisma runs a file statement by statement, and a lock that is not granted in time must
-- leave nothing behind. It then runs again after `prisma migrate resolve --rolled-back` with its name.
-- Only reporting's tables are locked, and nothing large is read under the locks.
BEGIN;

ALTER TABLE "reporting"."seller_orders"
  ADD COLUMN "shipping_tax_recorded" BOOLEAN,
  ADD COLUMN "platform_status" VARCHAR(16);

ALTER TABLE "reporting"."courier_invoices"
  ADD COLUMN "billed_amount" BIGINT,
  ADD COLUMN "billed_tax_amount" BIGINT;

ALTER TABLE "reporting"."order_net_revenue"
  ADD COLUMN "fees_complete" BOOLEAN;

-- CreateTable
CREATE TABLE "reporting"."fee_charges" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "fee_charge_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" BIGINT NOT NULL,
    "tax_amount" BIGINT,
    "charged_at" TIMESTAMPTZ(6) NOT NULL,
    "charged_day" DATE NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fee_charges_pkey" PRIMARY KEY ("market_id","fee_charge_id")
);

-- CreateIndex
CREATE INDEX "fee_charges_market_id_charged_day_idx" ON "reporting"."fee_charges"("market_id", "charged_day");

-- Hand-written from here on. The table is new, so its checks hold at once.
ALTER TABLE "reporting"."fee_charges"
  ADD CONSTRAINT "fee_charges_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "fee_charges_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "fee_charges_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "fee_charges_kind_check" CHECK ("kind" IN ('payment-processing', 'dispute')),
  -- A null tax was not stated; it is never 0 by default.
  ADD CONSTRAINT "fee_charges_amounts_check" CHECK (
    "amount" > 0 AND ("tax_amount" IS NULL OR "tax_amount" BETWEEN 0 AND "amount"));

-- Checked for every new row now; the next migration validates them.
ALTER TABLE "reporting"."seller_orders"
  -- Both columns are read together, and a tax nobody saved is stored as 0.
  ADD CONSTRAINT "seller_orders_own_tax_check" CHECK (
    ("shipping_tax_recorded" IS NULL) = ("platform_status" IS NULL)
    AND ("shipping_tax_recorded" IS NOT FALSE
      OR ("shipping_amount" <> 0 AND "shipping_tax_amount" = 0))) NOT VALID,
  ADD CONSTRAINT "seller_orders_platform_status_check" CHECK (
    "platform_status" IN ('registered', 'not-registered', 'unknown')) NOT VALID;
ALTER TABLE "reporting"."courier_invoices"
  -- A credit note is below zero, so only "a tax of an amount that was never read" is refused.
  ADD CONSTRAINT "courier_invoices_billed_check" CHECK (
    "billed_tax_amount" IS NULL OR "billed_amount" IS NOT NULL) NOT VALID;

-- One statement swaps the list, so the column is never without one. A small table: validated here.
ALTER TABLE "reporting"."backfill_progress"
  DROP CONSTRAINT "backfill_progress_kind_check",
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs',
      'net-revenue', 'referral-credits', 'admin-credits', 'discount-uses', 'points-credits',
      'tax-sales', 'tax-refunds', 'own-tax-sales', 'fee-charges', 'invoice-tax')) NOT VALID;
ALTER TABLE "reporting"."backfill_progress" VALIDATE CONSTRAINT "backfill_progress_kind_check";

-- Grants. A fee is copied once and never changes, like the row payments holds. Nothing is deleted.
GRANT UPDATE ("shipping_tax_recorded", "platform_status")
  ON TABLE "reporting"."seller_orders" TO "mondapac_app";
GRANT UPDATE ("billed_amount", "billed_tax_amount")
  ON TABLE "reporting"."courier_invoices" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "reporting"."fee_charges" TO "mondapac_app";
GRANT UPDATE ("fees_complete") ON TABLE "reporting"."order_net_revenue" TO "mondapac_app";

COMMIT;
