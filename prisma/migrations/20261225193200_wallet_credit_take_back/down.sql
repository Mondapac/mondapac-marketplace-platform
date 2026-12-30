-- Reverses 20261225193200_wallet_credit_take_back. A take-back has no other record, so the down
-- refuses while one exists.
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

-- The foreign key and the index go with their column.
ALTER TABLE "wallet"."credit_settlement_requests"
  DROP CONSTRAINT "credit_settlement_requests_take_back_reject_check",
  DROP CONSTRAINT "credit_settlement_requests_take_back_reason_check",
  DROP CONSTRAINT "credit_settlement_requests_take_back_check",
  DROP CONSTRAINT "credit_settlement_requests_kind_check",
  DROP COLUMN "take_back_reason",
  DROP COLUMN "kind",
  DROP COLUMN "credit_request_id",
  ALTER COLUMN "ticket_ref" SET NOT NULL;

COMMIT;
