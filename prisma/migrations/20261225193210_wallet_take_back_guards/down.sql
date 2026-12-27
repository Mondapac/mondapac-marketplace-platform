-- Reverses 20261225193210_wallet_take_back_guards. The function before it knows settlements only, so
-- the down refuses while a take-back exists.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- Before the look: a request that is being written is waited for and seen.
LOCK TABLE "wallet"."credit_settlement_requests" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "wallet"."credit_settlement_requests" WHERE "kind" = 'take-back') THEN
    RAISE EXCEPTION 'wallet.credit_settlement_requests: credit was taken back';
  END IF;
END $$;

DROP TRIGGER "journals_take_back" ON "wallet"."journals";
DROP FUNCTION "wallet"."check_take_back_journal"();

-- The function as 20261225192700 wrote it.
CREATE OR REPLACE FUNCTION "wallet"."check_settlement_request"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  good boolean;
BEGIN
  SELECT (r."status" IN ('settled', 'approved')) = (s."id" IS NOT NULL)
     AND (s."id" IS NULL OR (
           r."wallet_account_id", r."customer_account_id", r."currency", r."promo_minor", r."refund_minor",
           r."refund_outcome", r."payment_reference", r."ticket_ref", r."requested_by_account_id",
           r."idempotency_key", r."fingerprint")
         IS NOT DISTINCT FROM (
           s."wallet_account_id", s."customer_account_id", s."currency", s."promo_minor", s."refund_minor",
           s."refund_outcome", s."payment_reference", s."ticket_ref", s."settled_by_account_id",
           s."idempotency_key", s."fingerprint"))
     -- A request that was not carried out names the wallet of its customer too.
     AND EXISTS (SELECT 1 FROM "wallet"."accounts" a
                  WHERE a."market_id" = r."market_id" AND a."id" = r."wallet_account_id"
                    AND a."customer_account_id" = r."customer_account_id")
    INTO good
    FROM "wallet"."credit_settlement_requests" r
    LEFT JOIN "wallet"."credit_settlements" s ON s."market_id" = r."market_id" AND s."id" = r."id"
   WHERE r."market_id" = NEW."market_id" AND r."id" = NEW."id";
  -- Null: a settlement without a request.
  IF NOT COALESCE(good, false) THEN
    RAISE EXCEPTION 'wallet.settlement %: its request does not say the same', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;

COMMIT;
