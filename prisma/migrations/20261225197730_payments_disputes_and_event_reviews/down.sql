-- Reverses 20261225197730_payments_disputes_and_event_reviews. It refuses to run once an event was
-- reviewed (the audit log points at those rows) or a dispute is in an appeal.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE "payments"."disputes", "payments"."stripe_event_reviews" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "payments"."stripe_event_reviews") THEN
    RAISE EXCEPTION 'a Stripe event was reviewed: this migration cannot be reversed';
  END IF;
  IF EXISTS (SELECT 1 FROM "payments"."disputes"
             WHERE "status" IN ('appeal_needs_response', 'appeal_under_review')) THEN
    RAISE EXCEPTION 'a dispute is in an appeal: this migration cannot be reversed now';
  END IF;
END; $$;

DROP TABLE "payments"."stripe_event_reviews";
DROP FUNCTION "payments"."stripe_event_reviews_reject_mutation"();
DROP INDEX "payments"."disputes_market_id_funds_reinstated_at_id_idx";
DROP INDEX "payments"."disputes_market_id_funds_withdrawn_at_id_idx";
ALTER TABLE "payments"."disputes"
  DROP CONSTRAINT "disputes_status_check",
  ADD CONSTRAINT "disputes_status_check" CHECK ("status" IN ('warning_needs_response',
    'warning_under_review', 'warning_closed', 'needs_response', 'under_review', 'won', 'lost',
    'prevented'));
COMMIT;
