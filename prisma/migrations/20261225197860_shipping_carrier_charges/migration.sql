-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- What a courier itself says it charged for a delivery (Mondapac Drive's fee lines). Drive prices every
-- delivery and tells the platform each cost; the platform computes none.

-- 1. The quote the buyer was charged for, beside the booking, so the charges can be compared with it.
-- Every column is empty on the rows that exist, so the CHECKs hold at once; the table is small while
-- every courier is off.
ALTER TABLE "shipping"."carrier_bookings"
  ADD COLUMN "charged_quote" BIGINT,
  ADD COLUMN "charged_quote_currency" VARCHAR(3),
  ADD COLUMN "charges_recorded_at" TIMESTAMPTZ(6),
  ADD COLUMN "charges_over_cap_at" TIMESTAMPTZ(6),
  ADD CONSTRAINT "carrier_bookings_charged_quote_check" CHECK (
    num_nonnulls("charged_quote", "charged_quote_currency") IN (0, 2)
    AND ("charged_quote" IS NULL OR "charged_quote" >= 0)
    AND ("charged_quote_currency" IS NULL OR "charged_quote_currency" ~ '^[A-Z]{3}$')
  );

-- The quote is written once, with the booking.
GRANT UPDATE ("charges_recorded_at", "charges_over_cap_at")
  ON TABLE "shipping"."carrier_bookings" TO "mondapac_app";

-- 2. The charges, insert-only.
-- CreateTable
CREATE TABLE "shipping"."carrier_charges" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "fleet" TEXT NOT NULL,
    "booking_id" UUID NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "tax" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "external_ref" TEXT NOT NULL,
    "capped" BOOLEAN NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "fleet_recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "carrier_charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "carrier_charges_market_id_seller_order_id_idx" ON "shipping"."carrier_charges"("market_id", "seller_order_id");

-- CreateIndex
CREATE INDEX "carrier_charges_market_id_recorded_at_seller_order_id_idx" ON "shipping"."carrier_charges"("market_id", "recorded_at", "seller_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "carrier_charges_market_id_fleet_external_ref_key" ON "shipping"."carrier_charges"("market_id", "fleet", "external_ref");

-- AddForeignKey
ALTER TABLE "shipping"."carrier_charges" ADD CONSTRAINT "carrier_charges_market_id_booking_id_fkey" FOREIGN KEY ("market_id", "booking_id") REFERENCES "shipping"."carrier_bookings"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "shipping"."carrier_charges"
  ADD CONSTRAINT "carrier_charges_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "carrier_charges_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "carrier_charges_fleet_check" CHECK ("fleet" IN ('mondapac_drive', 'uber_direct', 'zoom2u', 'doordash_drive', 'auspost', 'fake_test')),
  ADD CONSTRAINT "carrier_charges_kind_check" CHECK (
    "kind" IN ('delivery-fee', 'waiting-fee', 'cancellation-fee', 'credit')),
  -- Only money given back is below zero, and the tax is a part of the amount.
  ADD CONSTRAINT "carrier_charges_amounts_check" CHECK (
    CASE WHEN "kind" = 'credit' THEN "amount" <= 0 AND "tax" BETWEEN "amount" AND 0
    ELSE "amount" >= 0 AND "tax" BETWEEN 0 AND "amount" END),
  ADD CONSTRAINT "carrier_charges_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "carrier_charges_external_ref_check" CHECK (char_length("external_ref") BETWEEN 1 AND 120);

GRANT SELECT, INSERT ON TABLE "shipping"."carrier_charges" TO "mondapac_app";

-- 3. How far the catch-up job has read a courier's own list.
-- CreateTable
CREATE TABLE "shipping"."carrier_charge_cursors" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "fleet" TEXT NOT NULL,
    "read_until" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "carrier_charge_cursors_pkey" PRIMARY KEY ("market_id","fleet")
);

ALTER TABLE "shipping"."carrier_charge_cursors"
  ADD CONSTRAINT "carrier_charge_cursors_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "carrier_charge_cursors_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "carrier_charge_cursors_fleet_check" CHECK ("fleet" IN ('mondapac_drive', 'uber_direct', 'zoom2u', 'doordash_drive', 'auspost', 'fake_test'));

GRANT SELECT, INSERT ON TABLE "shipping"."carrier_charge_cursors" TO "mondapac_app";
GRANT UPDATE ("read_until", "updated_at") ON TABLE "shipping"."carrier_charge_cursors" TO "mondapac_app";

-- 4. The delivery cost report says which price it used. Empty on the rows that exist, until the report
-- reads the delivery again. The CHECK holds the closed list only: the release before this one rewrites
-- these rows without the column, so a rule across columns would stop it after a rollback.
ALTER TABLE "reporting"."delivery_costs"
  ADD COLUMN "price_source" VARCHAR(8),
  ADD CONSTRAINT "delivery_costs_price_source_check" CHECK (
    "price_source" IN ('invoice', 'fleet', 'booked', 'quote'));

GRANT UPDATE ("price_source") ON TABLE "reporting"."delivery_costs" TO "mondapac_app";
