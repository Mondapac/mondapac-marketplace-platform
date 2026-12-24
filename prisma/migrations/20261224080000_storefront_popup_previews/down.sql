-- Reverses 20261224080000_storefront_popup_previews: every popup preview link is gone (an open
-- Preview window shows "This preview has ended" on its next read).
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "storefront"."popup_previews" FROM "mondapac_app";

DROP TABLE "storefront"."popup_previews";
