-- Reverses 20261222090100_ordering_product_pairs: the grant first, then the table. The pairs are a
-- derived table that the nightly job rebuilds, so nothing is lost for good.
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, DELETE ON TABLE "ordering"."product_pairs" FROM "mondapac_app";

DROP TABLE "ordering"."product_pairs";
