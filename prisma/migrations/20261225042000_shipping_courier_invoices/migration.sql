-- Courier invoices (delivery cost report, phase 3, PR 3.1a). An admin adds a fleet's invoice file, the
-- platform matches every line to its own booking and shows what does not agree. No payment and no
-- seller ledger. The file is never stored: only the mapped columns of its lines.
--  1. `courier_invoices`: one invoice of a fleet; a number is used once per fleet while not voided.
--  2. `courier_invoice_lines`: its charges, each with the booking it matched. `counts` marks the
--     lines of a delivery's confirmed cost: at most one per booking and kind (not for `adjustment` and
--     `other`), so two invoices can never count one charge.
--  3. `courier_invoice_layouts`: how the columns of a fleet's file were mapped, by its header row.
--  4. `carrier_bookings`: a unique (market_id, id), so that a line names only a booking of its Market.
-- Additive only. No CHECK holds an amount above zero: a fleet's credit is a negative amount.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "shipping"."courier_invoices" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "fleet" TEXT NOT NULL,
    "number" VARCHAR(60) NOT NULL,
    "issued_on" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "total_minor" BIGINT NOT NULL,
    "file_total_minor" BIGINT NOT NULL,
    "estimate_minor" BIGINT NOT NULL,
    "difference_minor" BIGINT NOT NULL,
    "line_count" INTEGER NOT NULL,
    "estimated_count" INTEGER NOT NULL,
    "unknown_estimate_count" INTEGER NOT NULL,
    "undecided_count" INTEGER NOT NULL,
    "period_from" DATE,
    "period_to" DATE,
    "amounts_included_gst" BOOLEAN NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,

    CONSTRAINT "courier_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipping"."courier_invoice_lines" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" UUID NOT NULL,
    "row_number" INTEGER NOT NULL,
    "courier_reference" VARCHAR(120),
    "order_reference" VARCHAR(60),
    "kind" TEXT NOT NULL,
    "billed_minor" BIGINT NOT NULL,
    "gst_minor" BIGINT,
    "currency" VARCHAR(3) NOT NULL,
    "charged_on" DATE,
    "result" TEXT NOT NULL,
    "booking_id" UUID,
    "seller_order_id" UUID,
    "seller_order_reference" VARCHAR(24),
    "estimate_minor" BIGINT,
    "decision" TEXT,
    "counts" BOOLEAN NOT NULL,

    CONSTRAINT "courier_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipping"."courier_invoice_layouts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "fleet" TEXT NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "mapping" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,

    CONSTRAINT "courier_invoice_layouts_pkey" PRIMARY KEY ("market_id","fleet","fingerprint")
);

-- CreateIndex
CREATE INDEX "courier_invoices_market_id_issued_on_id_idx" ON "shipping"."courier_invoices"("market_id", "issued_on", "id");

-- CreateIndex
CREATE UNIQUE INDEX "courier_invoices_market_id_id_key" ON "shipping"."courier_invoices"("market_id", "id");

-- CreateIndex
CREATE INDEX "courier_invoice_lines_market_id_booking_id_idx" ON "shipping"."courier_invoice_lines"("market_id", "booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "courier_invoice_lines_market_id_invoice_id_row_number_key" ON "shipping"."courier_invoice_lines"("market_id", "invoice_id", "row_number");

-- CreateIndex
CREATE UNIQUE INDEX "carrier_bookings_market_id_id_key" ON "shipping"."carrier_bookings"("market_id", "id");

-- AddForeignKey
ALTER TABLE "shipping"."courier_invoice_lines" ADD CONSTRAINT "courier_invoice_lines_market_id_invoice_id_fkey" FOREIGN KEY ("market_id", "invoice_id") REFERENCES "shipping"."courier_invoices"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "shipping"."courier_invoice_lines" ADD CONSTRAINT "courier_invoice_lines_market_id_booking_id_fkey" FOREIGN KEY ("market_id", "booking_id") REFERENCES "shipping"."carrier_bookings"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- One live invoice per fleet and number, whatever its letter case (a voided one frees its number).
CREATE UNIQUE INDEX "courier_invoices_number_live_key"
  ON "shipping"."courier_invoices" ("market_id", "fleet", lower("number")) WHERE "status" <> 'voided';

-- A delivery's charge of one kind counts once, across every invoice.
CREATE UNIQUE INDEX "courier_invoice_lines_counted_once_key"
  ON "shipping"."courier_invoice_lines" ("market_id", "booking_id", "kind")
  WHERE "counts" AND "kind" NOT IN ('adjustment', 'other');

ALTER TABLE "shipping"."courier_invoices"
  ADD CONSTRAINT "courier_invoices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_invoices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "courier_invoices_fleet_check" CHECK ("fleet" IN ('mondapac_drive', 'uber_direct', 'zoom2u', 'doordash_drive', 'auspost', 'fake_test')),
  ADD CONSTRAINT "courier_invoices_number_check" CHECK ("number" = btrim("number") AND "number" <> ''),
  ADD CONSTRAINT "courier_invoices_status_check" CHECK ("status" IN ('open', 'confirmed', 'voided')),
  ADD CONSTRAINT "courier_invoices_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "courier_invoices_difference_check" CHECK ("difference_minor" = "total_minor" - "estimate_minor"),
  ADD CONSTRAINT "courier_invoices_counts_check" CHECK ("line_count" BETWEEN 1 AND 5000 AND "undecided_count" BETWEEN 0 AND "line_count" AND "estimated_count" >= 0 AND "unknown_estimate_count" >= 0 AND "estimated_count" + "unknown_estimate_count" <= "line_count"),
  ADD CONSTRAINT "courier_invoices_confirmed_check" CHECK ("status" <> 'confirmed' OR "undecided_count" = 0),
  ADD CONSTRAINT "courier_invoices_period_check" CHECK (("period_from" IS NULL) = ("period_to" IS NULL) AND "period_from" <= "period_to"),
  ADD CONSTRAINT "courier_invoices_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "courier_invoices_updated_at_check" CHECK ("updated_at" >= "created_at");

ALTER TABLE "shipping"."courier_invoice_lines"
  ADD CONSTRAINT "courier_invoice_lines_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_invoice_lines_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "courier_invoice_lines_row_number_check" CHECK ("row_number" >= 2),
  ADD CONSTRAINT "courier_invoice_lines_kind_check" CHECK ("kind" IN ('delivery', 'waiting', 'return', 'cancel', 'adjustment', 'other')),
  ADD CONSTRAINT "courier_invoice_lines_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  -- Money given back is always an adjustment, so it always needs a decision.
  ADD CONSTRAINT "courier_invoice_lines_credit_check" CHECK ("billed_minor" >= 0 OR "kind" = 'adjustment'),
  ADD CONSTRAINT "courier_invoice_lines_result_check" CHECK ("result" IN ('matched', 'price-different', 'extra-charge', 'not-found', 'already-billed')),
  ADD CONSTRAINT "courier_invoice_lines_booking_check" CHECK (("booking_id" IS NULL) = ("result" = 'not-found') AND ("booking_id" IS NULL) = ("seller_order_id" IS NULL)),
  ADD CONSTRAINT "courier_invoice_lines_estimate_check" CHECK ("estimate_minor" IS NULL OR ("estimate_minor" >= 0 AND "booking_id" IS NOT NULL)),
  ADD CONSTRAINT "courier_invoice_lines_matched_check" CHECK ("result" <> 'matched' OR ("estimate_minor" IS NOT NULL AND "estimate_minor" = "billed_minor")),
  ADD CONSTRAINT "courier_invoice_lines_decision_check" CHECK ("decision" IN ('accepted', 'disputed')),
  -- What counts is a charge of a known delivery that was not disputed.
  ADD CONSTRAINT "courier_invoice_lines_counts_check" CHECK (NOT "counts" OR ("booking_id" IS NOT NULL AND "decision" IS DISTINCT FROM 'disputed'));

ALTER TABLE "shipping"."courier_invoice_layouts"
  ADD CONSTRAINT "courier_invoice_layouts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_invoice_layouts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "courier_invoice_layouts_fleet_check" CHECK ("fleet" IN ('mondapac_drive', 'uber_direct', 'zoom2u', 'doordash_drive', 'auspost', 'fake_test')),
  ADD CONSTRAINT "courier_invoice_layouts_fingerprint_check" CHECK ("fingerprint" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "courier_invoice_layouts_mapping_check" CHECK (jsonb_typeof("mapping") = 'object');

-- Insert-only until the decisions, Confirm and Void arrive with their own column grants (PR 3.2).
GRANT SELECT, INSERT ON TABLE "shipping"."courier_invoices" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "shipping"."courier_invoice_lines" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("mapping", "updated_at", "updated_by") ON TABLE "shipping"."courier_invoice_layouts" TO "mondapac_app";
