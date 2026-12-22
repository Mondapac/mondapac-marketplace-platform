-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "ordering"."offer_sales_ranks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "period" VARCHAR(4) NOT NULL,
    "rank" INTEGER NOT NULL,
    "offer_id" UUID NOT NULL,
    "buyers" INTEGER NOT NULL,
    "computed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "offer_sales_ranks_pkey" PRIMARY KEY ("market_id","period","rank")
);

-- CreateIndex
CREATE UNIQUE INDEX "offer_sales_ranks_market_id_period_offer_id_key" ON "ordering"."offer_sales_ranks"("market_id", "period", "offer_id");

-- Hand-written: scope, the three periods, ranks from 1 up to the per-period cap, and the minimum of
-- 3 distinct buyers an Offer needs to be ranked (showcases design, rules).
ALTER TABLE "ordering"."offer_sales_ranks"
  ADD CONSTRAINT "offer_sales_ranks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "offer_sales_ranks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "offer_sales_ranks_period_check" CHECK ("period" IN ('24h', '7d', '30d')),
  ADD CONSTRAINT "offer_sales_ranks_rank_check" CHECK ("rank" BETWEEN 1 AND 5000),
  ADD CONSTRAINT "offer_sales_ranks_buyers_check" CHECK ("buyers" >= 3);

-- Grants. The 15-minute job deletes a Market's rows and inserts the new ones; a row is never changed.
GRANT SELECT, INSERT, DELETE ON TABLE "ordering"."offer_sales_ranks" TO "mondapac_app";
