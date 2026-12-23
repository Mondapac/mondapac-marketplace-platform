-- Reverses 20261223020000_storefront_page_schedules: every page schedule is gone (waiting ones are
-- never published, pending returns never happen). Published versions stay as they are.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "storefront"."page_schedules" FROM "mondapac_app";

DROP TABLE "storefront"."page_schedules";
