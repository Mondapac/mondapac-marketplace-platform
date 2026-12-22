-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "ordering"."product_pairs" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "paired_product_id" UUID NOT NULL,
    "buyers" INTEGER NOT NULL,
    "computed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_pairs_pkey" PRIMARY KEY ("market_id","product_id","paired_product_id")
);

-- Hand-written: scope, a pair is of two different products and has at least the 3 distinct buyer
-- accounts "bought together" needs (related products design 3.2; never lower, so a lone buyer
-- cannot be read from a pair).
ALTER TABLE "ordering"."product_pairs"
  ADD CONSTRAINT "product_pairs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_pairs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_pairs_distinct_check" CHECK ("product_id" <> "paired_product_id"),
  ADD CONSTRAINT "product_pairs_buyers_check" CHECK ("buyers" >= 3);

-- Grants. The nightly job deletes a Market's rows and inserts the new ones; a row is never changed.
GRANT SELECT, INSERT, DELETE ON TABLE "ordering"."product_pairs" TO "mondapac_app";
