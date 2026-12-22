-- Reverses 20261222070000_engagement_showcase_counts: the grant first, then the table. The counts
-- are aggregate numbers only (no personal data); dropping the table loses the history of showcase
-- views and clicks, which nothing else depends on.
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, UPDATE ("impressions", "clicks", "updated_at"), DELETE ON TABLE "engagement"."showcase_counts" FROM "mondapac_app";

DROP TABLE "engagement"."showcase_counts";
