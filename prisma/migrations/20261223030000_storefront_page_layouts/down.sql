-- Reverses 20261223030000_storefront_page_layouts: every saved page layout is gone. Pages already
-- made from one are not touched (they hold their own copy).
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "storefront"."page_layouts" FROM "mondapac_app";

DROP TABLE "storefront"."page_layouts";
