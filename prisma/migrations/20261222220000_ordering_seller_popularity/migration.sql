-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "ordering"."seller_popularity" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "tier" SMALLINT NOT NULL,
    "computed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "seller_popularity_pkey" PRIMARY KEY ("market_id","seller_id")
);

-- Hand-written: scope, and the four coarse tiers (a seller under the first tier has no row). No
-- order or buyer count is stored.
ALTER TABLE "ordering"."seller_popularity"
  ADD CONSTRAINT "seller_popularity_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_popularity_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_popularity_tier_check" CHECK ("tier" BETWEEN 1 AND 4);

-- Grants. The 15-minute job deletes a Market's rows and inserts the new ones; a row is never changed.
GRANT SELECT, INSERT, DELETE ON TABLE "ordering"."seller_popularity" TO "mondapac_app";
