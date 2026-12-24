-- Reverses 20261225115000_marketing_campaigns: the grants first, then the tables. Every campaign,
-- its links and the confirmed occasion dates are lost with it; the promotions stay as they are.
-- The empty schema "marketing" stays, without its USAGE grant, as the leftover check of
-- docs/design/data/platform.md 10.5 expects.
SET lock_timeout = '5s';

REVOKE ALL ON ALL TABLES IN SCHEMA "marketing" FROM "mondapac_app";
REVOKE USAGE ON SCHEMA "marketing" FROM "mondapac_app";

DROP TABLE "marketing"."occasion_dates";
DROP TABLE "marketing"."campaign_promotions";
DROP TABLE "marketing"."campaigns";
