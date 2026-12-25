-- Marketing 3.1b: the store credit of an order, and of its refunds. Credit is a way to pay: no total,
-- tax or commission changes. The defaults keep an API node of the version before working. Nothing
-- writes a credit amount yet: checkout does in a later PR, behind its own switch.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "ordering"."orders" ADD COLUMN "credit_amount" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "ordering"."seller_orders"
  ADD COLUMN "credit_amount" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "refunded_credit_amount" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "ordering"."refunds"
  ADD COLUMN "credit_amount" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "card_settled_at" TIMESTAMPTZ(6),
  ADD COLUMN "credit_retry_at" TIMESTAMPTZ(6);

-- NOT VALID: checked on every new write at once, on the existing rows by 20261225166050 (a file is
-- one transaction, and the scan must not run under this file's locks).
ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_credit_amount_check" CHECK ("credit_amount" BETWEEN 0 AND "total_amount")
    NOT VALID;
-- Neither way of paying is ever given back more than it paid.
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_credit_amount_check" CHECK (
    "credit_amount" BETWEEN 0 AND "total_amount"
    AND "refunded_credit_amount" BETWEEN 0 AND LEAST("credit_amount", "refunded_amount")
    AND "refunded_amount" - "refunded_credit_amount" <= "total_amount" - "credit_amount") NOT VALID;
-- A refund with a credit part: its card part is settled before it succeeds (Stripe confirmed it, or
-- there was none and it is settled from the start, without a Stripe refund). Then it never fails.
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_credit_check" CHECK (
    "credit_amount" BETWEEN 0 AND "gross_amount"
    AND ("card_settled_at" IS NULL
      OR ("credit_amount" > 0
        AND ("credit_amount" = "gross_amount" OR "stripe_refund_id" IS NOT NULL)))
    AND ("credit_amount" < "gross_amount"
      OR ("card_settled_at" IS NOT NULL AND "stripe_refund_id" IS NULL))
    AND ("credit_retry_at" IS NULL OR "card_settled_at" IS NOT NULL)
    AND ("state" <> 'succeeded' OR "credit_amount" = 0 OR "card_settled_at" IS NOT NULL)
    AND ("state" <> 'failed' OR "card_settled_at" IS NULL)) NOT VALID;
-- A refund that succeeded has Stripe's id, unless all of it went back as store credit.
ALTER TABLE "ordering"."refunds" DROP CONSTRAINT "refunds_state_check";
ALTER TABLE "ordering"."refunds"
  ADD CONSTRAINT "refunds_state_check" CHECK (
    ("state" = 'pending' AND "settled_at" IS NULL)
    OR ("state" = 'succeeded' AND "settled_at" IS NOT NULL
      AND ("stripe_refund_id" IS NOT NULL OR "credit_amount" = "gross_amount"))
    OR ("state" = 'failed' AND "settled_at" IS NOT NULL)) NOT VALID;

-- At commit, the credit of an order is exactly the credit of its seller orders (23514). Both sides
-- are written once, at placement, so only a row with credit needs the look; an order without any
-- costs nothing.
CREATE FUNCTION "ordering"."orders_credit_matches"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  parent UUID;
  stored BIGINT;
  summed BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    parent := NEW."id";
  ELSE
    parent := NEW."order_id";
  END IF;
  SELECT o."credit_amount" INTO stored FROM "ordering"."orders" o
    WHERE o."market_id" = NEW."market_id" AND o."id" = parent;
  SELECT COALESCE(SUM(so."credit_amount"), 0) INTO summed FROM "ordering"."seller_orders" so
    WHERE so."market_id" = NEW."market_id" AND so."order_id" = parent;
  IF stored IS DISTINCT FROM summed THEN
    RAISE EXCEPTION 'ordering.orders: credit_amount differs from its seller orders'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "orders_credit_matches" AFTER INSERT ON "ordering"."orders"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."credit_amount" <> 0)
  EXECUTE FUNCTION "ordering"."orders_credit_matches"();
CREATE CONSTRAINT TRIGGER "seller_orders_credit_matches" AFTER INSERT ON "ordering"."seller_orders"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."credit_amount" <> 0)
  EXECUTE FUNCTION "ordering"."orders_credit_matches"();

-- The refunded credit of a seller order is, like its refunded gross, exactly its refunds'.
CREATE OR REPLACE FUNCTION "ordering"."seller_orders_refunded_matches"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  seller_order UUID;
  stored BIGINT;
  summed BIGINT;
  stored_credit BIGINT;
  summed_credit BIGINT;
BEGIN
  -- A field of the other table would not compile, so each table reads its own.
  IF TG_TABLE_NAME = 'seller_orders' THEN
    seller_order := NEW."id";
  ELSE
    seller_order := NEW."seller_order_id";
  END IF;
  SELECT so."refunded_amount", so."refunded_credit_amount" INTO stored, stored_credit
    FROM "ordering"."seller_orders" so
    WHERE so."market_id" = NEW."market_id" AND so."id" = seller_order;
  SELECT COALESCE(SUM(r."gross_amount"), 0), COALESCE(SUM(r."credit_amount"), 0)
    INTO summed, summed_credit FROM "ordering"."refunds" r
    WHERE r."market_id" = NEW."market_id" AND r."seller_order_id" = seller_order
      AND r."state" <> 'failed';
  IF stored IS DISTINCT FROM summed THEN
    RAISE EXCEPTION 'ordering.seller_orders: refunded_amount differs from its refunds'
      USING ERRCODE = 'check_violation';
  END IF;
  IF stored_credit IS DISTINCT FROM summed_credit THEN
    RAISE EXCEPTION 'ordering.seller_orders: refunded_credit_amount differs from its refunds'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER "seller_orders_refunded_matches" ON "ordering"."seller_orders";
CREATE CONSTRAINT TRIGGER "seller_orders_refunded_matches"
  AFTER UPDATE OF "refunded_amount", "refunded_credit_amount"
  ON "ordering"."seller_orders" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ordering"."seller_orders_refunded_matches"();

-- The time the card part was settled is written once.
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
  IF OLD."card_settled_at" IS NOT NULL
     AND NEW."card_settled_at" IS DISTINCT FROM OLD."card_settled_at" THEN
    RAISE EXCEPTION 'ordering.refunds: the card part is settled once' USING ERRCODE = 'check_violation';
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

-- The credit amounts themselves are written once: no UPDATE on them.
GRANT UPDATE ("refunded_credit_amount") ON TABLE "ordering"."seller_orders" TO "mondapac_app";
GRANT UPDATE ("card_settled_at", "credit_retry_at") ON TABLE "ordering"."refunds" TO "mondapac_app";
