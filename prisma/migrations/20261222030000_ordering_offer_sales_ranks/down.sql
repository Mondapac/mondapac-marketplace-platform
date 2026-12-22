-- Reverses 20261222030000_ordering_offer_sales_ranks: the grant first, then the table. The ranks are
-- a derived table that the 15-minute job rebuilds, so nothing is lost for good.
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, DELETE ON TABLE "ordering"."offer_sales_ranks" FROM "mondapac_app";

DROP TABLE "ordering"."offer_sales_ranks";
