-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Related products phase 4 (stats): two more daily numbers per showcase. Aggregate only, like the
-- two that exist: no product, account, cart or cookie is stored.
-- AlterTable
ALTER TABLE "engagement"."showcase_counts"
  ADD COLUMN "cart_adds" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "fallback_impressions" INTEGER NOT NULL DEFAULT 0;

-- Hand-written: non-negative, and a fallback impression is an impression.
ALTER TABLE "engagement"."showcase_counts"
  ADD CONSTRAINT "showcase_counts_cart_adds_check" CHECK ("cart_adds" >= 0),
  ADD CONSTRAINT "showcase_counts_fallback_impressions_check"
    CHECK ("fallback_impressions" >= 0 AND "fallback_impressions" <= "impressions");

-- Grants: the upsert adds to the two new counters like the others.
GRANT UPDATE ("cart_adds", "fallback_impressions") ON TABLE "engagement"."showcase_counts" TO "mondapac_app";
