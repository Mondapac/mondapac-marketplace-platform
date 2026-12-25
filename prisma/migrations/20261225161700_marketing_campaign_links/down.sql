-- Reverses 20261225161700_marketing_campaign_links: the grants first, then the tables. The links,
-- their opens, the partners and the source of every order so far are lost; campaigns, promotions
-- and orders stay as they are.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "marketing"."order_sources", "marketing"."campaign_partners",
  "marketing"."campaign_link_days", "marketing"."campaign_links" FROM "mondapac_app";

DROP TABLE "marketing"."order_sources";
DROP TABLE "marketing"."campaign_partners";
DROP TABLE "marketing"."campaign_link_days";
DROP TABLE "marketing"."campaign_links";
