-- Free delivery that the platform pays is an adviser topic of its own (ADR-0073, note of 27 December
-- 2026): the answer on discounts is given, the one on such a delivery is not. No answer is written.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "tax"."adviser_answers"
  DROP CONSTRAINT "adviser_answers_topic_check",
  ADD CONSTRAINT "adviser_answers_topic_check" CHECK ("topic" IN (
    'own-registration', 'unregistered-sellers', 'tax-invoice', 'adjustment-document', 'commission',
    'delivery', 'platform-discounts', 'platform-free-delivery', 'gifts-and-credit', 'costs',
    'accounting-method', 'seller-points'));
