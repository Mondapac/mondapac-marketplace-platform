-- FE-20261226-store-credit-take-back-fraud: an admin takes back store credit that a promotion gave (cashback, an
-- invite reward) after fraud. It is a take-back as of accounting PR 2.6, with the grant's journal in the
-- place of an admin credit; the second admin, the day total, the one pending request per wallet, the
-- expiry and the reversing journal are the same.
-- `grant_journal_id` has no foreign key, like `lot_id` of a journal: the check at COMMIT below requires a
-- fitting grant whatever the status, and a journal is never changed or deleted. So this locks one table
-- only, and no lock order with `journals` arises. A node of the release before leaves the column null.
-- The table holds a handful of rows, so the CHECKs read them in a moment.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "wallet"."credit_settlement_requests" ADD COLUMN "grant_journal_id" UUID;

ALTER TABLE "wallet"."credit_settlement_requests"
  DROP CONSTRAINT "credit_settlement_requests_take_back_check",
  -- A take-back names exactly one credit, of an admin or of a promotion, and its reason, and is
  -- promotional credit only; a settlement has none of them, and always its ticket. Never null.
  ADD CONSTRAINT "credit_settlement_requests_take_back_check" CHECK (
    num_nonnulls("credit_request_id", "grant_journal_id") = (CASE WHEN "kind" = 'take-back' THEN 1 ELSE 0 END)
    AND ("kind" = 'take-back') = ("take_back_reason" IS NOT NULL)
    AND ("kind" = 'take-back' OR "ticket_ref" IS NOT NULL)
    AND ("kind" = 'settle' OR ("promo_minor" > 0 AND "refund_minor" = 0))),
  -- No admin chose the customer or the amount of a promotion's credit.
  ADD CONSTRAINT "credit_settlement_requests_grant_reason_check" CHECK (
    "grant_journal_id" IS NULL OR "take_back_reason" IN ('duplicate', 'not-justified', 'misuse'));

-- CreateIndex
-- Hand-written: partial, the take-backs of a promotion's credit only.
CREATE INDEX "credit_settlement_requests_market_id_grant_journal_id_idx" ON "wallet"."credit_settlement_requests"("market_id", "grant_journal_id") WHERE "grant_journal_id" IS NOT NULL;

-- As 20261225193210 wrote it, and the grant of a promotion.
CREATE OR REPLACE FUNCTION "wallet"."check_settlement_request"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  request_kind text;
  good boolean;
BEGIN
  SELECT r."kind" INTO request_kind FROM "wallet"."credit_settlement_requests" r
   WHERE r."market_id" = NEW."market_id" AND r."id" = NEW."id";
  IF request_kind = 'take-back' THEN
    -- The credit was given, to this customer, in this currency: by an admin (`c`), or by the
    -- promotions (`g`, a grant of the system that no admin asked for). No settlement has its id; and it is
    -- `settled` or `approved` exactly when its journal exists. A journal with its key and another
    -- shape is refused whatever the status.
    SELECT NOT EXISTS (SELECT 1 FROM "wallet"."credit_settlements" s
                        WHERE s."market_id" = r."market_id" AND s."id" = r."id")
       AND EXISTS (SELECT 1 FROM "wallet"."accounts" a
                    WHERE a."market_id" = r."market_id" AND a."id" = r."wallet_account_id"
                      AND a."customer_account_id" = r."customer_account_id")
       AND CASE WHEN r."grant_journal_id" IS NULL THEN
             c."status" IN ('granted', 'approved')
             AND c."customer_account_id" = r."customer_account_id"
             AND c."currency" = r."currency"
           ELSE
             -- The wallet's currency is the request's (its foreign key).
             g."kind" = 'grant-promo' AND g."actor_kind" = 'system' AND g."reason_code" = 'promotion'
             AND g."wallet_account_id" = r."wallet_account_id"
           END
       AND (r."status" IN ('settled', 'approved')) = (j."id" IS NOT NULL)
       AND (j."id" IS NULL OR (
             j."kind" = 'clawback' AND j."order_id" IS NULL
             AND j."wallet_account_id" IS NOT DISTINCT FROM r."wallet_account_id"
             AND EXISTS (SELECT 1 FROM "wallet"."lots" l
                          WHERE l."market_id" = j."market_id" AND l."id" = j."lot_id"
                            AND l."journal_id" = COALESCE(r."grant_journal_id", c."journal_id"))
             AND (SELECT COUNT(*) = 2
                     AND COUNT(*) FILTER (WHERE p."account_id" = r."wallet_account_id"
                                            AND p."amount_minor" = -r."promo_minor") = 1
                     AND COUNT(*) FILTER (WHERE a."kind" = 'promo_expense'
                                            AND p."amount_minor" = r."promo_minor") = 1
                    FROM "wallet"."postings" p
                    JOIN "wallet"."accounts" a ON a."market_id" = p."market_id" AND a."id" = p."account_id"
                   WHERE p."market_id" = j."market_id" AND p."journal_id" = j."id")))
      INTO good
      FROM "wallet"."credit_settlement_requests" r
      LEFT JOIN "wallet"."admin_credit_requests" c ON c."market_id" = r."market_id" AND c."id" = r."credit_request_id"
      LEFT JOIN "wallet"."journals" g ON g."market_id" = r."market_id" AND g."id" = r."grant_journal_id"
      LEFT JOIN "wallet"."journals" j ON j."market_id" = r."market_id"
       AND j."idempotency_key" = 'sys:take-back:' || r."id"::text
     WHERE r."market_id" = NEW."market_id" AND r."id" = NEW."id";
    IF NOT COALESCE(good, false) THEN
      RAISE EXCEPTION 'wallet.take_back %: its credit or its journal does not say the same', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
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

-- As 20261225193210 wrote it, and the take-back of a promotion's credit. The clawbacks that
-- promotions makes on a refund have keys of their own and pass as before.
CREATE OR REPLACE FUNCTION "wallet"."check_take_back_journal"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  credit_id uuid;
  grant_id uuid;
BEGIN
  SELECT c."id", l."journal_id" INTO credit_id, grant_id
    FROM "wallet"."lots" l
    LEFT JOIN "wallet"."admin_credit_requests" c ON c."market_id" = l."market_id" AND c."journal_id" = l."journal_id"
   WHERE l."market_id" = NEW."market_id" AND l."id" = NEW."lot_id";
  IF credit_id IS NULL AND NOT starts_with(NEW."idempotency_key", 'sys:take-back:') THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "wallet"."credit_settlement_requests" r
     WHERE r."market_id" = NEW."market_id"
       AND (r."credit_request_id" = credit_id OR (credit_id IS NULL AND r."grant_journal_id" = grant_id))
       AND r."kind" = 'take-back' AND r."status" IN ('settled', 'approved')
       AND 'sys:take-back:' || r."id"::text = NEW."idempotency_key"
  ) THEN
    RAISE EXCEPTION 'wallet.journal %: a credit is taken back by its request only', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
