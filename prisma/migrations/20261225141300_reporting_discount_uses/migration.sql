-- Marketing plan PR 0.8: what each discount took off each seller order, for Analytics > Marketing.
-- A new, empty table filled by its own backfill; nothing else is locked but the small progress table.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "reporting"."discount_uses" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "discount_key" TEXT NOT NULL,
    "part_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "seller_order_id" UUID,
    "seller_id" UUID,
    "kind" VARCHAR(16) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_day" DATE NOT NULL,
    "on_delivery" BOOLEAN NOT NULL,
    "order_mark" SMALLINT NOT NULL,
    "use_mark" SMALLINT NOT NULL,
    "amount" BIGINT NOT NULL,
    "seller_share" BIGINT NOT NULL,
    "platform_share" BIGINT NOT NULL,
    "sales_amount" BIGINT,
    "released" BOOLEAN NOT NULL,
    "returned_seller_share" BIGINT NOT NULL,
    "returned_platform_share" BIGINT NOT NULL,
    "read_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "discount_uses_pkey" PRIMARY KEY ("market_id","discount_key","part_id")
);

-- CreateIndex
CREATE INDEX "discount_uses_market_id_confirmed_day_idx" ON "reporting"."discount_uses"("market_id", "confirmed_day");

-- CreateIndex
CREATE INDEX "discount_uses_market_id_order_id_idx" ON "reporting"."discount_uses"("market_id", "order_id");

ALTER TABLE "reporting"."discount_uses"
  ADD CONSTRAINT "discount_uses_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "discount_uses_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "discount_uses_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  -- The kind is the kind of the key: promotions' key of a promotion is its id.
  ADD CONSTRAINT "discount_uses_kind_check" CHECK (
    CASE "kind"
      WHEN 'promotion' THEN "discount_key" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      WHEN 'first-order' THEN "discount_key" = 'first-order'
      WHEN 'free-shipping' THEN "discount_key" LIKE 'free-shipping:_%'
      ELSE false
    END),
  -- Known to the seller order, or not known at all: then the row stands for the whole order.
  ADD CONSTRAINT "discount_uses_part_check" CHECK (
    CASE WHEN "seller_order_id" IS NULL THEN
      "part_id" = "order_id" AND "seller_id" IS NULL AND "sales_amount" IS NULL
    ELSE
      "part_id" = "seller_order_id" AND "seller_id" IS NOT NULL AND "sales_amount" IS NOT NULL
    END),
  ADD CONSTRAINT "discount_uses_marks_check" CHECK (
    "order_mark" IN (0, 1) AND "use_mark" IN (0, 1)),
  ADD CONSTRAINT "discount_uses_amounts_check" CHECK (
    "seller_share" >= 0
    AND "platform_share" >= 0
    AND "amount" = "seller_share" + "platform_share"
    AND "sales_amount" >= 0
    AND "returned_seller_share" BETWEEN 0 AND "seller_share"
    AND "returned_platform_share" BETWEEN 0 AND "platform_share"),
  -- A cancelled order gives the whole discount back once, not again with its refunds; and a refund
  -- of goods never gives a delivery discount back.
  ADD CONSTRAINT "discount_uses_returned_check" CHECK (
    NOT ("released" OR "on_delivery")
    OR ("returned_seller_share" = 0 AND "returned_platform_share" = 0));

ALTER TABLE "reporting"."backfill_progress" DROP CONSTRAINT "backfill_progress_kind_check";
ALTER TABLE "reporting"."backfill_progress"
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs',
      'net-revenue', 'referral-credits', 'admin-credits', 'discount-uses'));

-- Grants. Which discount, order and seller a row is about, its money and its day are written once;
-- only what is given back later may change. Nothing is ever deleted.
GRANT SELECT, INSERT ON TABLE "reporting"."discount_uses" TO "mondapac_app";
GRANT UPDATE (
  "released", "returned_seller_share", "returned_platform_share", "read_at"
) ON TABLE "reporting"."discount_uses" TO "mondapac_app";
