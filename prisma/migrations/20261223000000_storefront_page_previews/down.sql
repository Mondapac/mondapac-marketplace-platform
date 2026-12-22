-- Reverses 20261223000000_storefront_page_previews: every page preview link is gone (an open
-- Preview window shows "This preview has ended" on its next read).
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "storefront"."page_previews" FROM "mondapac_app";

DROP TABLE "storefront"."page_previews";
