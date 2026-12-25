-- Marketing 3.1c: store credit can pay a whole order, which then has no PaymentIntent. A captured
-- order says where its money came from: a PaymentIntent, or credit for the whole total. NOT VALID:
-- checked on every new write at once, on the existing rows by 20261225170050.
SET lock_timeout = '5s';

ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_captured_source_check" CHECK (
    "payment_state" <> 'captured'
    OR "stripe_payment_intent_id" IS NOT NULL
    OR "credit_amount" = "total_amount") NOT VALID;
