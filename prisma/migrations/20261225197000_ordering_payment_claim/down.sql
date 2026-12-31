-- Reverses 20261225197000_ordering_payment_claim. The version before looks at orders with store credit
-- only, and its CHECK refuses a time to finish on any other order.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_payment_finish_check";
UPDATE "ordering"."orders" SET "credit_finish_at" = NULL, "credit_finish_attempts" = 0
  WHERE "credit_amount" = 0 AND "credit_finish_at" IS NOT NULL;
ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_credit_finish_check" CHECK (
    "credit_finish_attempts" >= 0
    AND (("credit_finish_at" IS NULL AND "credit_finish_attempts" = 0) OR "credit_amount" > 0));
ALTER TABLE "ordering"."orders" DROP COLUMN "payment_claimed_at";
