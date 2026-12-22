-- Reverses 20261222200000_engagement_showcase_cart_adds: the grant, the checks, then the columns.
-- The two numbers are aggregate counts only; dropping them loses that history and nothing depends on it.
SET lock_timeout = '5s';

REVOKE UPDATE ("cart_adds", "fallback_impressions") ON TABLE "engagement"."showcase_counts" FROM "mondapac_app";

ALTER TABLE "engagement"."showcase_counts"
  DROP CONSTRAINT "showcase_counts_fallback_impressions_check",
  DROP CONSTRAINT "showcase_counts_cart_adds_check";

ALTER TABLE "engagement"."showcase_counts"
  DROP COLUMN "fallback_impressions",
  DROP COLUMN "cart_adds";
