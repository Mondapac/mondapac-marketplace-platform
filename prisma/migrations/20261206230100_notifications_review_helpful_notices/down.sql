-- Reverses 20261206230100_notifications_review_helpful_notices: the grants, then the table. The
-- counts buyers were told are lost, so the next run tells each recently voted review once more.
SET lock_timeout = '5s';

REVOKE UPDATE ("notified_count", "notified_at") ON TABLE "notifications"."review_helpful_notices" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "notifications"."review_helpful_notices" FROM "mondapac_app";
DROP TABLE "notifications"."review_helpful_notices";
