-- Reverses 20261225186400_notifications_seller_first_days: the grants, then the table. The record of
-- the mails taken is lost, so a seller approved before this runs gets neither mail afterwards.
SET lock_timeout = '5s';

REVOKE UPDATE ("first_live_event_id", "first_live_taken_at", "reminder_taken_at") ON TABLE "notifications"."seller_first_days" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "notifications"."seller_first_days" FROM "mondapac_app";
DROP TABLE "notifications"."seller_first_days";
