-- The lawyer's topics beside the tax adviser's (ADR-0073 decision 4.6): sign-up forms for guests,
-- marketing notifications on the email consent, and Google One Tap. They replace three switches of the
-- Market file. No row is written: every topic starts closed.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- One statement, so the table is never without the CHECK. It holds a few rows a year.
ALTER TABLE "tax"."adviser_answers"
  DROP CONSTRAINT "adviser_answers_topic_check",
  ADD CONSTRAINT "adviser_answers_topic_check" CHECK ("topic" IN (
    'own-registration', 'unregistered-sellers', 'tax-invoice', 'adjustment-document', 'commission',
    'delivery', 'platform-discounts', 'platform-free-delivery', 'gifts-and-credit', 'costs',
    'accounting-method', 'seller-points',
    'guest-sign-up-forms', 'push-marketing', 'google-one-tap'));
