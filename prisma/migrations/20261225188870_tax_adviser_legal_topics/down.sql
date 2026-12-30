-- Reverses 20261225188870_tax_adviser_legal_topics. Refused while an answer on a legal topic is kept,
-- prepared ones included: it is the proof the platform acted on. The release before reads its switches from the
-- Market file again, where all three are off.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "tax"."adviser_answers" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "tax"."adviser_answers"
    WHERE "topic" IN ('guest-sign-up-forms', 'push-marketing', 'google-one-tap')
  ) THEN
    RAISE EXCEPTION 'tax.adviser_answers: an answer on a legal topic is kept; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "tax"."adviser_answers"
  DROP CONSTRAINT "adviser_answers_topic_check",
  ADD CONSTRAINT "adviser_answers_topic_check" CHECK ("topic" IN (
    'own-registration', 'unregistered-sellers', 'tax-invoice', 'adjustment-document', 'commission',
    'delivery', 'platform-discounts', 'platform-free-delivery', 'gifts-and-credit', 'costs',
    'accounting-method', 'seller-points'));

COMMIT;
