-- Reverses 20261225193500_stripe_event_reruns. It refuses to run once an event was run again: those
-- rows say who did it, and the audit log points at them.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE "payments"."stripe_events", "payments"."stripe_event_reruns" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "payments"."stripe_event_reruns") THEN
    RAISE EXCEPTION 'a Stripe event was run again: this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "payments"."stripe_event_reruns";
DROP FUNCTION "payments"."stripe_event_reruns_reject_mutation"();
ALTER TABLE "payments"."stripe_events"
  DROP CONSTRAINT "stripe_events_attempts_base_check",
  DROP COLUMN "attempts_base";
COMMIT;
