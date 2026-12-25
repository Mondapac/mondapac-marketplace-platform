-- Reverses 20261225182100_notifications_automatic_mails: the grants, then the tables. Who got which
-- email is lost, so set the Market's `automaticMails.mode` to `off` first and wait seven days before
-- switching it on again.
SET lock_timeout = '5s';

REVOKE UPDATE ("is_on", "version", "changed_at", "changed_by_account_id") ON TABLE "notifications"."automatic_mail_switches" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "notifications"."automatic_mail_switches" FROM "mondapac_app";
REVOKE UPDATE ("state", "taken_at") ON TABLE "notifications"."automatic_mails" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "notifications"."automatic_mails" FROM "mondapac_app";
DROP TABLE "notifications"."automatic_mail_switches";
DROP TABLE "notifications"."automatic_mails";
