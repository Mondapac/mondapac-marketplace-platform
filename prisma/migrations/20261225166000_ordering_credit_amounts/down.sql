-- Reverses 20261225166000_ordering_credit_amounts. The credit an order was paid with would be lost,
-- and its refunds would all go to the card, so the down refuses while one exists.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ordering"."orders" WHERE "credit_amount" <> 0) THEN
    RAISE EXCEPTION 'ordering.orders: orders paid with store credit exist';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION "ordering"."refunds_settle_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."state" <> 'pending' THEN
    IF (to_jsonb(NEW) - 'ledger_recorded_at' - 'ledger_attempts')
       IS DISTINCT FROM (to_jsonb(OLD) - 'ledger_recorded_at' - 'ledger_attempts') THEN
      RAISE EXCEPTION 'ordering.refunds: a settled refund never changes' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."ledger_recorded_at" IS DISTINCT FROM OLD."ledger_recorded_at"
        OR NEW."ledger_attempts" IS DISTINCT FROM OLD."ledger_attempts" THEN
    RAISE EXCEPTION 'ordering.refunds: only a settled refund reaches the ledger' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."attempts" < OLD."attempts" THEN
    RAISE EXCEPTION 'ordering.refunds: attempts only grow' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."stripe_refund_id" IS NOT NULL
     AND NEW."stripe_refund_id" IS DISTINCT FROM OLD."stripe_refund_id" THEN
    RAISE EXCEPTION 'ordering.refunds: the Stripe refund id never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."ledger_attempts" < OLD."ledger_attempts" THEN
    RAISE EXCEPTION 'ordering.refunds: ledger attempts only grow' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."ledger_recorded_at" IS NOT NULL
     AND NEW."ledger_recorded_at" IS DISTINCT FROM OLD."ledger_recorded_at" THEN
    RAISE EXCEPTION 'ordering.refunds: the ledger marker never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER "seller_orders_refunded_matches" ON "ordering"."seller_orders";
CREATE CONSTRAINT TRIGGER "seller_orders_refunded_matches" AFTER UPDATE OF "refunded_amount"
  ON "ordering"."seller_orders" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ordering"."seller_orders_refunded_matches"();
CREATE OR REPLACE FUNCTION "ordering"."seller_orders_refunded_matches"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  seller_order UUID;
  stored BIGINT;
  summed BIGINT;
BEGIN
  -- A field of the other table would not compile, so each table reads its own.
  IF TG_TABLE_NAME = 'seller_orders' THEN
    seller_order := NEW."id";
  ELSE
    seller_order := NEW."seller_order_id";
  END IF;
  SELECT so."refunded_amount" INTO stored FROM "ordering"."seller_orders" so
    WHERE so."market_id" = NEW."market_id" AND so."id" = seller_order;
  SELECT COALESCE(SUM(r."gross_amount"), 0) INTO summed FROM "ordering"."refunds" r
    WHERE r."market_id" = NEW."market_id" AND r."seller_order_id" = seller_order
      AND r."state" <> 'failed';
  IF stored IS DISTINCT FROM summed THEN
    RAISE EXCEPTION 'ordering.seller_orders: refunded_amount differs from its refunds'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER "seller_orders_credit_matches" ON "ordering"."seller_orders";
DROP TRIGGER "orders_credit_matches" ON "ordering"."orders";
DROP FUNCTION "ordering"."orders_credit_matches"();

ALTER TABLE "ordering"."refunds"
  DROP CONSTRAINT "refunds_state_check",
  DROP CONSTRAINT "refunds_credit_check";
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_state_check" CHECK (
    ("state" = 'pending' AND "settled_at" IS NULL)
    OR ("state" = 'succeeded' AND "settled_at" IS NOT NULL AND "stripe_refund_id" IS NOT NULL)
    OR ("state" = 'failed' AND "settled_at" IS NOT NULL));
ALTER TABLE "ordering"."seller_orders" DROP CONSTRAINT "seller_orders_credit_amount_check";
ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_credit_amount_check";

ALTER TABLE "ordering"."refunds"
  DROP COLUMN "credit_retry_at", DROP COLUMN "card_settled_at", DROP COLUMN "credit_amount";
ALTER TABLE "ordering"."seller_orders"
  DROP COLUMN "refunded_credit_amount", DROP COLUMN "credit_amount";
ALTER TABLE "ordering"."orders" DROP COLUMN "credit_amount";
