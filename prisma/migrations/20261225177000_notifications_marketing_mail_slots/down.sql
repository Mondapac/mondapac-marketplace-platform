-- Reverses 20261225177000_notifications_marketing_mail_slots: the grants, then the table. Which
-- customers got mail this week is lost, so switch marketing mail off first and wait 7 days before
-- switching it on again.
SET lock_timeout = '5s';

REVOKE UPDATE ("previous_at", "latest_at", "version") ON TABLE "notifications"."marketing_mail_slots" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "notifications"."marketing_mail_slots" FROM "mondapac_app";
DROP TABLE "notifications"."marketing_mail_slots";
