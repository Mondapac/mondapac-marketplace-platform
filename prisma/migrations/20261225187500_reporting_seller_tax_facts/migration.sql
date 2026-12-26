-- Tax section PR 2.1: the seller's tax on each sale and refund, for Analytics > Tax. A new, empty
-- table filled by the sales writers and by two passes of the history backfill; nothing else is locked
-- but the small progress table.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "reporting"."seller_tax_facts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "source_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "seller_zone" VARCHAR(64) NOT NULL,
    "seller_day" DATE NOT NULL,
    "seller_status" VARCHAR(16) NOT NULL,
    "tax_recorded" BOOLEAN NOT NULL,
    "taxable_amount" BIGINT NOT NULL,
    "tax_free_amount" BIGINT NOT NULL,
    "unregistered_amount" BIGINT NOT NULL,
    "unrecorded_amount" BIGINT NOT NULL,
    "tax_amount" BIGINT NOT NULL,
    "delivery_amount" BIGINT NOT NULL,
    "delivery_tax_amount" BIGINT NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "seller_tax_facts_pkey" PRIMARY KEY ("market_id","kind","source_id")
);

-- CreateIndex
CREATE INDEX "seller_tax_facts_market_id_seller_day_seller_id_idx" ON "reporting"."seller_tax_facts"("market_id", "seller_day", "seller_id");

ALTER TABLE "reporting"."seller_tax_facts"
  ADD CONSTRAINT "seller_tax_facts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_tax_facts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_tax_facts_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "seller_tax_facts_kind_check" CHECK (
    CASE "kind" WHEN 'sale' THEN "source_id" = "seller_order_id" WHEN 'refund' THEN true ELSE false END),
  ADD CONSTRAINT "seller_tax_facts_zone_check" CHECK ("seller_zone" <> ''),
  ADD CONSTRAINT "seller_tax_facts_status_check" CHECK (
    "seller_status" IN ('registered', 'not-registered', 'unknown')),
  ADD CONSTRAINT "seller_tax_facts_amounts_check" CHECK (
    "taxable_amount" >= 0
    AND "tax_free_amount" >= 0
    AND "unregistered_amount" >= 0
    AND "unrecorded_amount" >= 0
    AND "delivery_amount" >= 0
    AND "delivery_tax_amount" BETWEEN 0 AND "delivery_amount"),
  -- Tax only on goods that were taxed, or whose rate is not known.
  ADD CONSTRAINT "seller_tax_facts_tax_check" CHECK (
    "tax_amount" BETWEEN 0 AND "taxable_amount" + "unrecorded_amount"),
  -- "At 0 because the seller was not registered" is only ever said of such a seller, whose goods are
  -- then never called tax free because of what they are.
  ADD CONSTRAINT "seller_tax_facts_unregistered_check" CHECK (
    CASE WHEN "seller_status" = 'not-registered'
      THEN "tax_free_amount" = 0 ELSE "unregistered_amount" = 0 END),
  -- An unknown tax is never read as known.
  ADD CONSTRAINT "seller_tax_facts_recorded_check" CHECK (
    NOT "tax_recorded" OR "unrecorded_amount" = 0);

-- One statement swaps the list, so the column is never without one.
ALTER TABLE "reporting"."backfill_progress"
  DROP CONSTRAINT "backfill_progress_kind_check",
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs',
      'net-revenue', 'referral-credits', 'admin-credits', 'discount-uses', 'points-credits',
      'tax-sales', 'tax-refunds')) NOT VALID;
ALTER TABLE "reporting"."backfill_progress" VALIDATE CONSTRAINT "backfill_progress_kind_check";

-- Grants. Which document, order and seller a row is about, its currency and its zone are written
-- once. Nothing is ever deleted.
GRANT SELECT, INSERT ON TABLE "reporting"."seller_tax_facts" TO "mondapac_app";
GRANT UPDATE (
  "occurred_at", "seller_day", "seller_status", "tax_recorded", "taxable_amount", "tax_free_amount",
  "unregistered_amount", "unrecorded_amount", "tax_amount", "delivery_amount", "delivery_tax_amount",
  "updated_at"
) ON TABLE "reporting"."seller_tax_facts" TO "mondapac_app";
