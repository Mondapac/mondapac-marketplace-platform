-- Reverses 20261224013000_engagement_slider_counts: the grant first, then the table. The counts
-- are aggregate numbers only (no personal data); dropping the table loses the history of slide
-- views and clicks, which nothing else depends on.
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, UPDATE ("impressions", "clicks", "updated_at"), DELETE ON TABLE "engagement"."slider_counts" FROM "mondapac_app";

DROP TABLE "engagement"."slider_counts";
