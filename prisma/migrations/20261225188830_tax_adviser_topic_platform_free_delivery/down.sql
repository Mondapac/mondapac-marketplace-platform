-- Reverses 20261225188830_tax_adviser_topic_platform_free_delivery. Refused once the topic has an answer,
-- a prepared one included: the check before knows no such topic.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "tax"."adviser_answers" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "tax"."adviser_answers" WHERE "topic" = 'platform-free-delivery') THEN
    RAISE EXCEPTION 'tax.adviser_answers: platform-free-delivery has an answer; this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "tax"."adviser_answers"
  DROP CONSTRAINT "adviser_answers_topic_check",
  ADD CONSTRAINT "adviser_answers_topic_check" CHECK ("topic" IN (
    'own-registration', 'unregistered-sellers', 'tax-invoice', 'adjustment-document', 'commission',
    'delivery', 'platform-discounts', 'gifts-and-credit', 'costs',
    'accounting-method', 'seller-points'));
COMMIT;
