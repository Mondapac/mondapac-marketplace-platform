-- Three rare money faults (31 Dec 2026). An order claims its cart before its money is taken, so two
-- payments of one cart are never both taken; and the worker looks at the payment of every order, not
-- only of one with store credit. An API node of the version before keeps working: it sets neither.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "ordering"."orders" ADD COLUMN "payment_claimed_at" TIMESTAMPTZ(6);

-- The old CHECK allowed a time to finish only for an order with store credit.
ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_credit_finish_check";
-- NOT VALID: checked on every new write at once, on the existing rows by 20261225197010.
ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_payment_finish_check" CHECK (
    "credit_finish_attempts" >= 0
    AND ("credit_finish_at" IS NOT NULL OR "credit_finish_attempts" = 0)
    AND ("payment_claimed_at" IS NULL OR "payment_state" <> 'none')) NOT VALID;

GRANT UPDATE ("payment_claimed_at") ON TABLE "ordering"."orders" TO "mondapac_app";

-- The orders that wait now, also one that has been stuck for long: the worker looks at each once more.
-- Few rows: only orders inside or just after their payment window are pending.
UPDATE "ordering"."orders" SET "credit_finish_at" = now()
  WHERE "status" = 'pending-payment' AND "credit_finish_at" IS NULL
    AND "stripe_payment_intent_id" IS NOT NULL;
