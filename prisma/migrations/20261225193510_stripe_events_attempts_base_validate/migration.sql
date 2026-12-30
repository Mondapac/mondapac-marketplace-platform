SET lock_timeout = '5s';

-- In its own transaction, after the column: a scan under SHARE UPDATE EXCLUSIVE, so events go on.
ALTER TABLE "payments"."stripe_events" VALIDATE CONSTRAINT "stripe_events_attempts_base_check";
