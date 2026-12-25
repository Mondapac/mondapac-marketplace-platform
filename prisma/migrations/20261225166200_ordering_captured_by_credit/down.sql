-- Reverses 20261225166200_ordering_captured_by_credit. The version before cannot confirm or refund an
-- order without a PaymentIntent, so the down refuses while a paid one, or one being paid, exists.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ordering"."orders"
      WHERE "payment_state" IN ('authorised', 'captured') AND "stripe_payment_intent_id" IS NULL
        AND "credit_amount" = "total_amount") THEN
    RAISE EXCEPTION 'ordering.orders: orders paid in full with store credit exist';
  END IF;
END $$;

ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_captured_source_check";
