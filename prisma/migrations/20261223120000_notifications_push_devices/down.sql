-- Reverses 20261223120000_notifications_push_devices. Drops every phone that had order notifications
-- on: the members turn them on again in the panel.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "notifications"."push_devices";
