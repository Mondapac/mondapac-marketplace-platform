-- Reporting (delivery cost report, PR 3.3): the confirmed cost of a delivery. `delivery_costs` learns
-- what confirmed courier invoices billed: the status `confirmed`, the price expected before the
-- invoice (kept so the report can show the difference), the other charges and the ones in dispute.
-- One new table holds what belongs to an invoice and to no delivery, and how far the deliveries on it
-- were read again. Existing rows were written before any invoice could be confirmed: their estimate
-- is their courier price.
-- Safety: a blocked statement fails instead of queueing. The table is young (one row per courier
-- delivery), so the backfill and the CHECKs, which read it whole, take a moment.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "reporting"."delivery_costs"
  ADD COLUMN "courier_estimate_amount" BIGINT,
  ADD COLUMN "invoice_other_amount" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "disputed_charges" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "disputed_amount" BIGINT NOT NULL DEFAULT 0;

UPDATE "reporting"."delivery_costs"
SET "courier_estimate_amount" = "courier_price_amount"
WHERE "courier_price_amount" IS NOT NULL;

ALTER TABLE "reporting"."delivery_costs"
  DROP CONSTRAINT "delivery_costs_cost_status_check",
  DROP CONSTRAINT "delivery_costs_result_check";
ALTER TABLE "reporting"."delivery_costs"
  ADD CONSTRAINT "delivery_costs_cost_status_check" CHECK (
    "cost_status" IN ('confirmed', 'estimate', 'unknown', 'waiting', 'not-counted', 'not-recorded')),
  -- An unknown cost is null, never zero, and the figures of a told one always add up. Only a
  -- confirmed cost may have another courier price than the one expected.
  ADD CONSTRAINT "delivery_costs_result_check" CHECK (
    CASE WHEN "cost_status" IN ('confirmed', 'estimate') THEN
      "courier_estimate_amount" IS NOT NULL
      AND "courier_price_amount" IS NOT NULL
      AND "cost_amount" IS NOT NULL
      AND "result_amount" IS NOT NULL
      AND ("cost_status" = 'confirmed' OR "courier_price_amount" = "courier_estimate_amount")
      AND "cost_amount" = "courier_price_amount" + "fees_amount" + "invoice_other_amount"
      AND "result_amount" = "buyer_paid_amount" - "cost_amount" - "credited_by_mistake_amount"
    ELSE
      "courier_estimate_amount" IS NULL
      AND "courier_price_amount" IS NULL
      AND "cost_amount" IS NULL
      AND "result_amount" IS NULL
    END),
  ADD CONSTRAINT "delivery_costs_invoice_check" CHECK (
    "courier_estimate_amount" >= 0
    AND "disputed_charges" >= 0
    AND ("disputed_charges" > 0 OR "disputed_amount" = 0));

GRANT UPDATE (
  "courier_estimate_amount", "invoice_other_amount", "disputed_charges", "disputed_amount"
) ON TABLE "reporting"."delivery_costs" TO "mondapac_app";

-- CreateTable
CREATE TABLE "reporting"."courier_invoices" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" UUID NOT NULL,
    "fleet" VARCHAR(32) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "issued_on" DATE NOT NULL,
    "unplaced_charges" INTEGER NOT NULL,
    "unplaced_amount" BIGINT NOT NULL,
    "read_at" TIMESTAMPTZ(6) NOT NULL,
    "sync_requested_at" TIMESTAMPTZ(6) NOT NULL,
    "sync_after" UUID,
    "sync_failed_facts" INTEGER NOT NULL,
    "sync_finished_at" TIMESTAMPTZ(6),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "courier_invoices_pkey" PRIMARY KEY ("market_id","invoice_id")
);

-- CreateIndex
CREATE INDEX "courier_invoices_market_id_issued_on_idx" ON "reporting"."courier_invoices"("market_id", "issued_on");

ALTER TABLE "reporting"."courier_invoices"
  ADD CONSTRAINT "courier_invoices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_invoices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "courier_invoices_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  -- The form of a fleet code only: the fleets are shipping's list.
  ADD CONSTRAINT "courier_invoices_fleet_check" CHECK ("fleet" ~ '^[a-z][a-z0-9_]*$'),
  ADD CONSTRAINT "courier_invoices_unplaced_check" CHECK (
    "unplaced_charges" >= 0 AND ("unplaced_charges" > 0 OR "unplaced_amount" = 0)),
  ADD CONSTRAINT "courier_invoices_sync_check" CHECK ("sync_failed_facts" >= 0);

-- Grants. The invoice's identity is written once; nothing is ever deleted.
GRANT SELECT, INSERT ON TABLE "reporting"."courier_invoices" TO "mondapac_app";
GRANT UPDATE (
  "unplaced_charges", "unplaced_amount", "read_at", "sync_requested_at", "sync_after",
  "sync_failed_facts", "sync_finished_at"
) ON TABLE "reporting"."courier_invoices" TO "mondapac_app";
