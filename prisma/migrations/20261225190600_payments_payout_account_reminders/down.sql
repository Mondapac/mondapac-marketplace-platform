-- Reverses 20261225190600_payments_payout_account_reminders. The stored reminders are lost: they hold no
-- money decision, only that a mail was asked for (the audit keeps who asked).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP TABLE "payments"."payout_account_reminders";
DROP FUNCTION "payments"."payout_account_reminders_reject_mutation"();
COMMIT;
