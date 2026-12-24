-- Reporting (delivery cost report, PR 1.3): what each courier delivery brought in and what it cost
-- the platform, one row per paid courier seller order, written from the reporting facades of
-- ordering, shipping and commission-payouts by the event worker, the nightly reconcile and the
-- backfill. One new, empty table; the only change to an existing table is the kind CHECK of
-- `reporting.backfill_progress` (a handful of rows), which now also allows the backfill's row.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "reporting"."delivery_costs" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "paid_at" TIMESTAMPTZ(6) NOT NULL,
    "paid_day" DATE NOT NULL,
    "delivery_method" VARCHAR(16) NOT NULL,
    "delivery_state" VARCHAR(3),
    "stage" VARCHAR(24) NOT NULL,
    "quoted_fleet" VARCHAR(32),
    "booked_fleet" VARCHAR(32),
    "price_amount" BIGINT NOT NULL,
    "discount_amount" BIGINT NOT NULL,
    "free_delivery_reason" VARCHAR(16),
    "refunded_amount" BIGINT NOT NULL,
    "buyer_paid_amount" BIGINT NOT NULL,
    "quote_amount" BIGINT,
    "margin_amount" BIGINT,
    "booked_price_amount" BIGINT,
    "courier_price_amount" BIGINT,
    "fees_amount" BIGINT NOT NULL,
    "credited_by_mistake_amount" BIGINT NOT NULL,
    "cost_status" VARCHAR(16) NOT NULL,
    "cost_amount" BIGINT,
    "result_amount" BIGINT,
    "read_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "delivery_costs_pkey" PRIMARY KEY ("market_id","seller_order_id")
);

-- CreateIndex
CREATE INDEX "delivery_costs_market_id_paid_day_idx" ON "reporting"."delivery_costs"("market_id", "paid_day");

-- CreateIndex
CREATE INDEX "delivery_costs_market_id_seller_id_paid_day_idx" ON "reporting"."delivery_costs"("market_id", "seller_id", "paid_day");

-- CreateIndex
CREATE INDEX "delivery_costs_market_id_order_id_idx" ON "reporting"."delivery_costs"("market_id", "order_id");

-- Hand-written: partial indexes, which the Prisma schema cannot declare.
-- The deliveries by result (the biggest losses, the list sorted by result).
CREATE INDEX "delivery_costs_market_id_result_amount_seller_order_id_idx"
  ON "reporting"."delivery_costs" ("market_id", "result_amount", "seller_order_id")
  WHERE "result_amount" IS NOT NULL;
-- The nightly reconcile's keyset over the deliveries whose cost is still open: few at any time.
CREATE INDEX "delivery_costs_market_id_seller_order_id_unsettled_idx"
  ON "reporting"."delivery_costs" ("market_id", "seller_order_id")
  WHERE "cost_status" IN ('unknown', 'waiting');

ALTER TABLE "reporting"."delivery_costs"
  ADD CONSTRAINT "delivery_costs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "delivery_costs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "delivery_costs_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "delivery_costs_delivery_method_check" CHECK (
    "delivery_method" IN ('instant', 'same_day', 'scheduled')),
  -- A region code, never a postcode (as on `seller_orders`).
  ADD CONSTRAINT "delivery_costs_delivery_state_check" CHECK ("delivery_state" ~ '^[A-Z0-9]{1,3}$'),
  ADD CONSTRAINT "delivery_costs_stage_check" CHECK (
    "stage" IN ('awaiting-acceptance', 'to-prepare', 'ready', 'shipped', 'delivered', 'cancelled', 'refunded')),
  -- The form of a fleet code only: the fleets are shipping's list.
  ADD CONSTRAINT "delivery_costs_fleets_check" CHECK (
    "quoted_fleet" ~ '^[a-z][a-z0-9_]*$' AND "booked_fleet" ~ '^[a-z][a-z0-9_]*$'),
  ADD CONSTRAINT "delivery_costs_amounts_check" CHECK (
    "price_amount" >= 0
    AND "discount_amount" BETWEEN 0 AND "price_amount"
    AND "refunded_amount" >= 0
    AND "quote_amount" >= 0
    AND "margin_amount" >= 0
    AND "booked_price_amount" >= 0
    AND "courier_price_amount" >= 0
    AND "fees_amount" >= 0
    AND "credited_by_mistake_amount" >= 0),
  ADD CONSTRAINT "delivery_costs_buyer_paid_check" CHECK (
    "buyer_paid_amount" = "price_amount" - "discount_amount" - "refunded_amount"),
  -- A reason only with a discount; a discount without one is older than the reason.
  ADD CONSTRAINT "delivery_costs_free_delivery_reason_check" CHECK (
    "free_delivery_reason" IS NULL
    OR ("free_delivery_reason" IN ('threshold', 'offer', 'both') AND "discount_amount" > 0)),
  -- The quote is whole or absent, and it is absent exactly on a delivery older than quotes.
  ADD CONSTRAINT "delivery_costs_quote_check" CHECK (
    ("quote_amount" IS NULL) = ("quoted_fleet" IS NULL)
    AND ("quote_amount" IS NULL) = ("margin_amount" IS NULL)
    AND ("quote_amount" IS NULL) = ("cost_status" = 'not-recorded')),
  ADD CONSTRAINT "delivery_costs_cost_status_check" CHECK (
    "cost_status" IN ('estimate', 'unknown', 'waiting', 'not-counted', 'not-recorded')),
  -- An unknown cost is null, never zero, and the figures of a told one always add up.
  ADD CONSTRAINT "delivery_costs_result_check" CHECK (
    CASE WHEN "cost_status" = 'estimate' THEN
      "courier_price_amount" IS NOT NULL
      AND "cost_amount" IS NOT NULL
      AND "result_amount" IS NOT NULL
      AND "cost_amount" = "courier_price_amount" + "fees_amount"
      AND "result_amount" = "buyer_paid_amount" - "cost_amount" - "credited_by_mistake_amount"
    ELSE
      "courier_price_amount" IS NULL AND "cost_amount" IS NULL AND "result_amount" IS NULL
    END);

ALTER TABLE "reporting"."backfill_progress" DROP CONSTRAINT "backfill_progress_kind_check";
ALTER TABLE "reporting"."backfill_progress"
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs'));

-- Grants. The delivery's identity, its payment, its method and the first record time are written
-- once; only what an owner can report differently later may change. Nothing is ever deleted.
GRANT SELECT, INSERT ON TABLE "reporting"."delivery_costs" TO "mondapac_app";
GRANT UPDATE (
  "delivery_state", "stage", "quoted_fleet", "booked_fleet", "price_amount", "discount_amount",
  "free_delivery_reason", "refunded_amount", "buyer_paid_amount", "quote_amount", "margin_amount",
  "booked_price_amount", "courier_price_amount", "fees_amount", "credited_by_mistake_amount",
  "cost_status", "cost_amount", "result_amount", "read_at"
) ON TABLE "reporting"."delivery_costs" TO "mondapac_app";
