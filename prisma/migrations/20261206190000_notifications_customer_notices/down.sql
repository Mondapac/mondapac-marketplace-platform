-- Reverses 20261206190000_notifications_customer_notices: the customer notices (and their reads,
-- by the cascade) are deleted, then the column, its index and checks go and the audience is
-- limited to sellers and admins again.
SET lock_timeout = '5s';

DELETE FROM "notifications"."in_app_notices" WHERE "audience" = 'customer';

ALTER TABLE "notifications"."in_app_notices"
  DROP CONSTRAINT "in_app_notices_account_id_check",
  DROP CONSTRAINT "in_app_notices_audience_check",
  ADD CONSTRAINT "in_app_notices_audience_check" CHECK ("audience" IN ('seller', 'admin'));

DROP INDEX "notifications"."in_app_notices_market_id_account_id_id_idx";

ALTER TABLE "notifications"."in_app_notices" DROP COLUMN "account_id";
