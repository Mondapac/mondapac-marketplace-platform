-- Marketing 3.1b part 2: when the worker looks again at an order whose card holds the money and
-- whose store credit is not yet taken for good, and when the admins were told about the credit of a
-- refund. The defaults keep an API node of the version before working.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "ordering"."orders"
  ADD COLUMN "credit_finish_at" TIMESTAMPTZ(6),
  ADD COLUMN "credit_finish_attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ordering"."refunds" ADD COLUMN "credit_alerted_at" TIMESTAMPTZ(6);

-- NOT VALID: checked on every new write at once, on the existing rows by 20261225166150.
ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_credit_finish_check" CHECK (
    "credit_finish_attempts" >= 0
    AND (("credit_finish_at" IS NULL AND "credit_finish_attempts" = 0) OR "credit_amount" > 0))
    NOT VALID;
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_credit_alerted_check" CHECK (
    "credit_alerted_at" IS NULL OR "card_settled_at" IS NOT NULL) NOT VALID;

-- The worker's queue: only orders with credit that wait for their payment to be finished.
CREATE INDEX "orders_market_id_credit_finish_at_id_idx" ON "ordering"."orders"
  ("market_id", "credit_finish_at", "id")
  WHERE "status" = 'pending-payment' AND "credit_finish_at" IS NOT NULL;

GRANT UPDATE ("credit_finish_at", "credit_finish_attempts") ON TABLE "ordering"."orders" TO "mondapac_app";
GRANT UPDATE ("credit_alerted_at") ON TABLE "ordering"."refunds" TO "mondapac_app";
