-- Reverses 20261224070000_engagement_popup_counts: the grant first, then the table. The counts are
-- aggregate numbers only (no personal data); dropping the table loses the history of popup views,
-- uses and closes, which nothing else depends on.
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, UPDATE ("shown", "used", "closed", "updated_at"), DELETE ON TABLE "engagement"."popup_counts" FROM "mondapac_app";

DROP TABLE "engagement"."popup_counts";
