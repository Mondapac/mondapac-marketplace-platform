-- Reverses 20261225160000_marketing_campaign_contents. Which site content belonged to a campaign is
-- lost with it; the pages, popups, slides and showcases stay as they are.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "marketing"."campaign_contents" FROM "mondapac_app";
DROP TABLE "marketing"."campaign_contents";
