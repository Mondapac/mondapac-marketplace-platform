-- Reverses 20261225192700_wallet_settlement_requests. A settlement done at once is in
-- `credit_settlements` in full; a request that needed a second admin is not, so the down refuses while
-- one exists.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- Before the look: a request that is being written is waited for and seen.
LOCK TABLE "wallet"."credit_settlement_requests" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "wallet"."credit_settlement_requests" WHERE "status" <> 'settled') THEN
    RAISE EXCEPTION 'wallet.credit_settlement_requests: requests for a second admin exist';
  END IF;
END $$;

DROP TRIGGER "credit_settlements_request_check" ON "wallet"."credit_settlements";
DROP TABLE "wallet"."credit_settlement_requests";
DROP FUNCTION "wallet"."check_settlement_request"();
DROP FUNCTION "wallet"."guard_settlement_request_update"();
DROP FUNCTION "wallet"."guard_settlement_request_insert"();

-- The function as 20261025130000 wrote it.
CREATE OR REPLACE FUNCTION "wallet"."guard_posting_insert"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  journal_wallet uuid;
  account_kind text;
  account_currency text;
BEGIN
  SELECT j."wallet_account_id" INTO journal_wallet FROM "wallet"."journals" j
   WHERE j."market_id" = NEW."market_id" AND j."id" = NEW."journal_id";
  IF NEW."wallet_account_id" IS DISTINCT FROM journal_wallet THEN
    RAISE EXCEPTION 'wallet.postings: wallet_account_id differs from its journal''s'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT a."kind", a."currency" INTO account_kind, account_currency FROM "wallet"."accounts" a
   WHERE a."market_id" = NEW."market_id" AND a."id" = NEW."account_id";
  IF (account_kind = 'credit_liability' AND NEW."wallet_account_id" IS DISTINCT FROM NEW."account_id")
     OR (account_kind = 'holds' AND NEW."wallet_account_id" IS NULL) THEN
    RAISE EXCEPTION 'wallet.postings: a % leg belongs to the journal of its wallet', account_kind
      USING ERRCODE = 'check_violation';
  END IF;
  IF account_currency <> NEW."currency"
     OR EXISTS (SELECT 1 FROM "wallet"."postings" p
                 WHERE p."market_id" = NEW."market_id" AND p."journal_id" = NEW."journal_id"
                   AND p."currency" <> NEW."currency") THEN
    RAISE EXCEPTION 'wallet.postings: currency % differs from its account or its journal', NEW."currency"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END; $$;

COMMIT;
