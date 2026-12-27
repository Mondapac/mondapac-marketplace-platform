-- Refused by the CHECK once an answer to the topic exists: answers are evidence and stay.
SET lock_timeout = '5s';

ALTER TABLE "tax"."adviser_answers"
  DROP CONSTRAINT "adviser_answers_topic_check",
  ADD CONSTRAINT "adviser_answers_topic_check" CHECK ("topic" IN (
    'own-registration', 'unregistered-sellers', 'tax-invoice', 'adjustment-document', 'commission',
    'delivery', 'platform-discounts', 'gifts-and-credit', 'costs', 'accounting-method'));
