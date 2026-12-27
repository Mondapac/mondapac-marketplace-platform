-- One more topic the tax adviser answers (ADR-0073 decision 4, ADR-0078): the extra points a shop pays for.
-- The table holds a few rows an admin wrote by hand, so the check runs in one step.
SET lock_timeout = '5s';

ALTER TABLE "tax"."adviser_answers"
  DROP CONSTRAINT "adviser_answers_topic_check",
  ADD CONSTRAINT "adviser_answers_topic_check" CHECK ("topic" IN (
    'own-registration', 'unregistered-sellers', 'tax-invoice', 'adjustment-document', 'commission',
    'delivery', 'platform-discounts', 'gifts-and-credit', 'costs', 'accounting-method', 'seller-points'));
