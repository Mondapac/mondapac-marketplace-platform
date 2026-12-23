-- Reverses 20261223200000_notifications_push_delivery_health. The counts and past alerts are lost; a
-- service that still fails is alerted again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "notifications"."push_delivery_alerts";
DROP TABLE "notifications"."push_delivery_counts";
