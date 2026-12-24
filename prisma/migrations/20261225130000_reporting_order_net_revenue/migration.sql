-- Reporting (net revenue, PR 2.1): Mondapac's net revenue of each paid order, with its seven parts,
-- and the credit given outside an order. Two new, empty tables; the only change to an existing table
-- is the kind CHECK of `reporting.backfill_progress` (a handful of rows), which now also allows the
-- rows of the three backfills of PR 2.2.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "reporting"."order_net_revenue" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "paid_at" TIMESTAMPTZ(6) NOT NULL,
    "paid_day" DATE NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'waiting',
    "net_amount" BIGINT,
    "goods_state" VARCHAR(16) NOT NULL DEFAULT 'waiting',
    "goods_read_at" TIMESTAMPTZ(6),
    "gmv_amount" BIGINT,
    "seller_order_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "courier_seller_orders" INTEGER,
    "ledger_commission_amount" BIGINT,
    "platform_discount_amount" BIGINT,
    "platform_refund_amount" BIGINT,
    "commission_state" VARCHAR(16) NOT NULL DEFAULT 'waiting',
    "commission_amount" BIGINT,
    "delivery_state" VARCHAR(16) NOT NULL DEFAULT 'waiting',
    "delivery_result_amount" BIGINT,
    "cashback_state" VARCHAR(16) NOT NULL DEFAULT 'waiting',
    "cashback_amount" BIGINT,
    "cashback_read_at" TIMESTAMPTZ(6),
    "fee_state" VARCHAR(16) NOT NULL DEFAULT 'waiting',
    "fee_amount" BIGINT,
    "fee_read_at" TIMESTAMPTZ(6),
    "dispute_state" VARCHAR(16) NOT NULL DEFAULT 'waiting',
    "lost_dispute_amount" BIGINT,
    "dispute_read_at" TIMESTAMPTZ(6),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "order_net_revenue_pkey" PRIMARY KEY ("market_id","order_id")
);

-- CreateTable
CREATE TABLE "reporting"."platform_credits" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "source" VARCHAR(16) NOT NULL,
    "credit_id" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "given_at" TIMESTAMPTZ(6) NOT NULL,
    "given_day" DATE NOT NULL,
    "amount" BIGINT NOT NULL,
    "taken_back_amount" BIGINT NOT NULL,
    "read_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_credits_pkey" PRIMARY KEY ("market_id","source","credit_id")
);

-- CreateIndex
CREATE INDEX "order_net_revenue_market_id_paid_day_status_idx" ON "reporting"."order_net_revenue"("market_id", "paid_day", "status");

-- CreateIndex
CREATE INDEX "platform_credits_market_id_given_day_idx" ON "reporting"."platform_credits"("market_id", "given_day");

-- Hand-written: a partial index, which the Prisma schema cannot declare. The nightly check's keyset
-- over the orders a later read can still settle, whatever their age (PR 2.2): few at any time.
CREATE INDEX "order_net_revenue_market_id_order_id_unsettled_idx"
  ON "reporting"."order_net_revenue" ("market_id", "order_id")
  WHERE "status" IN ('waiting', 'disputed', 'unknown');

ALTER TABLE "reporting"."order_net_revenue"
  ADD CONSTRAINT "order_net_revenue_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "order_net_revenue_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "order_net_revenue_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "order_net_revenue_status_check" CHECK (
    "status" IN ('counted', 'waiting', 'disputed', 'unknown', 'not-recorded')),
  -- Only the states each part can have.
  ADD CONSTRAINT "order_net_revenue_states_check" CHECK (
    "goods_state" IN ('known', 'waiting', 'not-recorded')
    AND "commission_state" IN ('known', 'waiting', 'not-recorded')
    AND "delivery_state" IN ('known', 'waiting', 'unknown', 'not-recorded')
    AND "cashback_state" IN ('known', 'waiting', 'unknown')
    AND "fee_state" IN ('known', 'waiting', 'unknown')
    AND "dispute_state" IN ('known', 'waiting', 'disputed', 'unknown')),
  -- An unknown part is null, never zero, and a known one always has its amount.
  ADD CONSTRAINT "order_net_revenue_parts_check" CHECK (
    ("platform_discount_amount" IS NOT NULL) = ("goods_state" = 'known')
    AND ("platform_refund_amount" IS NOT NULL) = ("goods_state" = 'known')
    AND ("commission_amount" IS NOT NULL) = ("commission_state" = 'known')
    AND ("delivery_result_amount" IS NOT NULL) = ("delivery_state" = 'known')
    AND ("cashback_amount" IS NOT NULL) = ("cashback_state" = 'known')
    AND ("fee_amount" IS NOT NULL) = ("fee_state" = 'known')
    AND ("lost_dispute_amount" IS NOT NULL) = ("dispute_state" = 'known')),
  -- A part that was never read waits.
  ADD CONSTRAINT "order_net_revenue_reads_check" CHECK (
    ("goods_read_at" IS NOT NULL OR ("goods_state" = 'waiting' AND "commission_state" = 'waiting'
      AND "delivery_state" = 'waiting'))
    AND ("cashback_read_at" IS NOT NULL OR "cashback_state" = 'waiting')
    AND ("fee_read_at" IS NOT NULL OR "fee_state" = 'waiting')
    AND ("dispute_read_at" IS NOT NULL OR "dispute_state" = 'waiting')),
  -- What every read of the order tells, whatever its state.
  ADD CONSTRAINT "order_net_revenue_goods_check" CHECK (
    "seller_order_ids" IS NOT NULL
    AND array_position("seller_order_ids", NULL) IS NULL
    AND ("goods_read_at" IS NOT NULL) = ("gmv_amount" IS NOT NULL)
    AND ("goods_read_at" IS NOT NULL) = ("courier_seller_orders" IS NOT NULL)
    AND ("goods_read_at" IS NOT NULL) = ("ledger_commission_amount" IS NOT NULL)
    AND ("goods_read_at" IS NOT NULL) = (cardinality("seller_order_ids") > 0)
    AND ("goods_read_at" IS NULL
      OR "courier_seller_orders" BETWEEN 0 AND cardinality("seller_order_ids"))),
  -- The delivery result may be a loss. The discounts may be below zero by the minor units a partial
  -- refund was rounded by: at most one per refund of a line, held exactly by the domain rule.
  ADD CONSTRAINT "order_net_revenue_amounts_check" CHECK (
    "gmv_amount" >= 0
    AND "commission_amount" >= 0
    AND "platform_discount_amount" >= -1000
    AND "platform_refund_amount" >= 0
    AND "cashback_amount" >= 0
    AND "fee_amount" >= 0
    AND "lost_dispute_amount" >= 0),
  -- The order counts exactly when every part is known, and then its net revenue is their signed sum.
  ADD CONSTRAINT "order_net_revenue_net_check" CHECK (
    ("status" = 'counted') = (
      "goods_state" = 'known' AND "commission_state" = 'known' AND "delivery_state" = 'known'
      AND "cashback_state" = 'known' AND "fee_state" = 'known' AND "dispute_state" = 'known')
    AND CASE WHEN "status" = 'counted' THEN
      "net_amount" IS NOT NULL
      AND "net_amount" = "commission_amount" + "delivery_result_amount" - "platform_discount_amount"
        - "cashback_amount" - "platform_refund_amount" - "fee_amount" - "lost_dispute_amount"
    ELSE
      "net_amount" IS NULL
    END);

ALTER TABLE "reporting"."platform_credits"
  ADD CONSTRAINT "platform_credits_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "platform_credits_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "platform_credits_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  -- A cashback belongs to its order, never here.
  ADD CONSTRAINT "platform_credits_kind_check" CHECK (
    ("source" = 'promotions' AND "kind" IN ('referrer-reward', 'referee-reward'))
    OR ("source" = 'wallet' AND "kind" = 'admin-credit')),
  ADD CONSTRAINT "platform_credits_amounts_check" CHECK (
    "amount" >= 0 AND "taken_back_amount" BETWEEN 0 AND "amount");

ALTER TABLE "reporting"."backfill_progress" DROP CONSTRAINT "backfill_progress_kind_check";
ALTER TABLE "reporting"."backfill_progress"
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs',
      'net-revenue', 'referral-credits', 'admin-credits'));

-- Grants. What identifies an order or a credit, its day and the first record time are written once;
-- nothing is ever deleted.
GRANT SELECT, INSERT ON TABLE "reporting"."order_net_revenue" TO "mondapac_app";
GRANT UPDATE (
  "status", "net_amount", "goods_state", "goods_read_at", "gmv_amount", "seller_order_ids",
  "courier_seller_orders", "ledger_commission_amount", "platform_discount_amount",
  "platform_refund_amount", "commission_state", "commission_amount", "delivery_state",
  "delivery_result_amount", "cashback_state", "cashback_amount", "cashback_read_at", "fee_state",
  "fee_amount", "fee_read_at", "dispute_state", "lost_dispute_amount", "dispute_read_at",
  "updated_at"
) ON TABLE "reporting"."order_net_revenue" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "reporting"."platform_credits" TO "mondapac_app";
GRANT UPDATE ("amount", "taken_back_amount", "read_at") ON TABLE "reporting"."platform_credits"
  TO "mondapac_app";
