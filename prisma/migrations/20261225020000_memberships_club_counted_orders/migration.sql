-- The buyer club's order counting (membership plan v5.2 section 6, PR 1.1): one row per delivered
-- seller order with what the buyer paid for the goods and what was refunded, and the place of the
-- daily compare. New empty tables: nothing is locked. The rows are filled by the worker.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "memberships"."club_counted_orders" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "delivered_at" TIMESTAMPTZ(6) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "paid_goods_minor" BIGINT NOT NULL,
    "refunded_goods_minor" BIGINT NOT NULL,
    "refund_kept_minor" BIGINT NOT NULL,
    "counted_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "club_counted_orders_pkey" PRIMARY KEY ("market_id","seller_order_id")
);

-- CreateTable
CREATE TABLE "memberships"."club_counting_sweeps" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "window_from" TIMESTAMPTZ(6) NOT NULL,
    "window_to" TIMESTAMPTZ(6) NOT NULL,
    "after_delivered_at" TIMESTAMPTZ(6),
    "after_seller_order_id" UUID,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "club_counting_sweeps_pkey" PRIMARY KEY ("market_id")
);

-- CreateIndex. A buyer's purchases of the last days, and every row of an erased account.
CREATE INDEX "club_counted_orders_market_id_account_id_delivered_at_idx" ON "memberships"."club_counted_orders"("market_id", "account_id", "delivered_at");

-- Hand-written: scope and value checks.
ALTER TABLE "memberships"."club_counted_orders"
  ADD CONSTRAINT "club_counted_orders_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "club_counted_orders_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "club_counted_orders_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "club_counted_orders_amounts_check" CHECK (
    "refund_kept_minor" >= 0
    AND "refund_kept_minor" <= "refunded_goods_minor"
    AND "refunded_goods_minor" <= "paid_goods_minor");

ALTER TABLE "memberships"."club_counting_sweeps"
  ADD CONSTRAINT "club_counting_sweeps_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "club_counting_sweeps_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "club_counting_sweeps_window_check" CHECK ("window_from" < "window_to"),
  ADD CONSTRAINT "club_counting_sweeps_after_check" CHECK (("after_delivered_at" IS NULL) = ("after_seller_order_id" IS NULL));

-- Grants. Of a counted order only the refunded amounts change; the rows of an erased account are
-- deleted. The place of the compare is overwritten, never deleted.
GRANT SELECT, INSERT, DELETE, UPDATE ("refunded_goods_minor", "refund_kept_minor", "updated_at")
  ON TABLE "memberships"."club_counted_orders" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("started_at", "window_from", "window_to", "after_delivered_at", "after_seller_order_id", "finished_at")
  ON TABLE "memberships"."club_counting_sweeps" TO "mondapac_app";
