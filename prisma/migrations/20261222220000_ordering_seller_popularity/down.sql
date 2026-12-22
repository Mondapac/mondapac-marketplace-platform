-- Reverses 20261222220000_ordering_seller_popularity: the grant first, then the table. The tiers are
-- a derived table that the 15-minute job rebuilds, so nothing is lost for good.
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, DELETE ON TABLE "ordering"."seller_popularity" FROM "mondapac_app";

DROP TABLE "ordering"."seller_popularity";
