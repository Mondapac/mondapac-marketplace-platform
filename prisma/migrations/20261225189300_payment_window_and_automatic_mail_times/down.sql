-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261225189300_payment_window_and_automatic_mail_times: every Market is on the values of
-- the code again (30 minutes; the emails' first times). The history of the changes goes with the
-- tables; the audit rows stay.
DROP TABLE "notifications"."automatic_mail_times";
DROP TABLE "ordering"."payment_window_versions";
