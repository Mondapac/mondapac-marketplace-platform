-- Reverses 20261206200000_notifications_review_requests: the grants, then the table. The record of
-- review request mails taken is lost, so a delivery still in its window gets no further mail.
SET lock_timeout = '5s';

REVOKE UPDATE ("first_taken_at", "second_taken_at") ON TABLE "notifications"."review_requests" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "notifications"."review_requests" FROM "mondapac_app";
DROP TABLE "notifications"."review_requests";
