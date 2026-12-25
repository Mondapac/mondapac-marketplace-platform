-- Reverses 20261225185700_notifications_points_change_notices: the grants, then the table. Who was told
-- about a change is lost: while a change that takes something away waits to start, applying it again
-- mails every buyer with points once more, so cancel that change or let it start first.
SET lock_timeout = '5s';

REVOKE UPDATE ("attempts", "next_try_at", "sent_at") ON TABLE "notifications"."points_change_notices" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "notifications"."points_change_notices" FROM "mondapac_app";
DROP TABLE "notifications"."points_change_notices";
