-- Reverses 20261225166100_ordering_credit_finish. The version before never finishes an order whose
-- credit is waiting, so the down refuses while one exists.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ordering"."orders"
      WHERE "status" = 'pending-payment' AND "credit_finish_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'ordering.orders: orders wait for their store credit to be taken';
  END IF;
END $$;

DROP INDEX "ordering"."orders_market_id_credit_finish_at_id_idx";
ALTER TABLE "ordering"."refunds" DROP CONSTRAINT "refunds_credit_alerted_check";
ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_credit_finish_check";
ALTER TABLE "ordering"."refunds" DROP COLUMN "credit_alerted_at";
ALTER TABLE "ordering"."orders"
  DROP COLUMN "credit_finish_attempts", DROP COLUMN "credit_finish_at";
