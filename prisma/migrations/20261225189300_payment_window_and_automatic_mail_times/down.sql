-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Reverses 20261225189300_payment_window_and_automatic_mail_times: every Market is on the values of
-- the code again (30 minutes; the emails' first times). The history of the changes goes with the
-- tables; the audit rows stay.
-- Before this, and before going back to older code alone: switch the automatic emails off. Without
-- "not_before" a customer who got the win-back at an earlier time would get it again at 60 days, so
-- it stays off until the last of them is past day 67.
DROP TABLE "notifications"."automatic_mail_times";
DROP TABLE "ordering"."payment_window_versions";
