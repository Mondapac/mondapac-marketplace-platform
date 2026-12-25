-- Reverses 20261225178052_notifications_customer_push_devices. Drops every device customers turned
-- notifications on in: they turn them on again in Settings.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "notifications"."customer_push_devices";
