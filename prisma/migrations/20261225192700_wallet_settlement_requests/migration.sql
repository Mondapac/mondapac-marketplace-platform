-- FE-20261227-settle-credit-limits: a settlement of store credit above the caps of an admin's credit
-- waits for a second admin. Every settlement gets a row in `credit_settlement_requests`: `settled` at
-- once, or `pending` and then `approved`, `rejected` or `expired`. One that is carried out has a row
-- with the same id in `credit_settlements`, as before. A payment made outside the wallet is named by
-- one settlement only.
-- FE-20261227-wallet-seal-journal-postings: a journal takes its postings in its own transaction only.
-- The table is new, and `credit_settlements` holds a handful of rows at most (its first release is the
-- one before this), so the copy is short. A node of the release before cannot settle after this
-- migration (its row has no request): it is refused, nothing is written.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- First: no settlement of an old node runs beside the copy below, and none holds this table while it
-- waits for `accounts`, which the foreign key locks (a deadlock).
LOCK TABLE "wallet"."credit_settlements" IN SHARE ROW EXCLUSIVE MODE;

-- CreateTable
CREATE TABLE "wallet"."credit_settlement_requests" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "wallet_account_id" UUID NOT NULL,
    "customer_account_id" UUID NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "promo_minor" BIGINT NOT NULL,
    "refund_minor" BIGINT NOT NULL,
    "refund_outcome" TEXT,
    "payment_reference" TEXT,
    "payment_reference_key" TEXT,
    "ticket_ref" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "approval_reason" TEXT,
    "requested_by_account_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "local_day" DATE NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "decided_by_account_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_reason_code" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,

    CONSTRAINT "credit_settlement_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_settlement_requests_market_id_requested_by_account_i_idx" ON "wallet"."credit_settlement_requests"("market_id", "requested_by_account_id", "local_day");

-- CreateIndex
CREATE INDEX "credit_settlement_requests_market_id_status_requested_at_id_idx" ON "wallet"."credit_settlement_requests"("market_id", "status", "requested_at" DESC, "id" DESC);

-- CreateIndex
-- Hand-written: partial, the pending requests only (the expiry sweep).
CREATE INDEX "credit_settlement_requests_market_id_expires_at_id_idx" ON "wallet"."credit_settlement_requests"("market_id", "expires_at", "id") WHERE "status" = 'pending';

-- CreateIndex
CREATE UNIQUE INDEX "credit_settlement_requests_market_id_id_key" ON "wallet"."credit_settlement_requests"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_settlement_requests_market_id_idempotency_key_key" ON "wallet"."credit_settlement_requests"("market_id", "idempotency_key");

-- Hand-written: one pending request per wallet, and one standing settlement per payment.
CREATE UNIQUE INDEX "credit_settlement_requests_one_pending_key" ON "wallet"."credit_settlement_requests"("market_id", "wallet_account_id") WHERE "status" = 'pending';
CREATE UNIQUE INDEX "credit_settlement_requests_payment_key" ON "wallet"."credit_settlement_requests"("market_id", "payment_reference_key") WHERE "status" IN ('settled', 'pending', 'approved');

-- AddForeignKey
ALTER TABLE "wallet"."credit_settlement_requests" ADD CONSTRAINT "credit_settlement_requests_market_id_wallet_account_id_cur_fkey" FOREIGN KEY ("market_id", "wallet_account_id", "currency") REFERENCES "wallet"."accounts"("market_id", "id", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "wallet"."credit_settlement_requests"
  ADD CONSTRAINT "credit_settlement_requests_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "credit_settlement_requests_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "credit_settlement_requests_amounts_check" CHECK ("promo_minor" >= 0 AND "refund_minor" >= 0 AND "promo_minor" + "refund_minor" > 0),
  ADD CONSTRAINT "credit_settlement_requests_refund_outcome_check" CHECK (("refund_minor" > 0) = ("refund_outcome" IS NOT NULL) AND ("refund_outcome" IS NULL OR "refund_outcome" IN ('paid-back', 'given-up'))),
  -- As on `credit_settlements`: never a card or a bank account number.
  ADD CONSTRAINT "credit_settlement_requests_payment_reference_check" CHECK ((COALESCE("refund_outcome", '') = 'paid-back') = ("payment_reference" IS NOT NULL) AND ("payment_reference" IS NULL OR ("payment_reference" ~ '^[A-Za-z0-9][A-Za-z0-9._#/-]{2,63}$' AND "payment_reference" ~ '[A-Za-z]' AND "payment_reference" !~ '([0-9][._#/-]*){12}'))),
  ADD CONSTRAINT "credit_settlement_requests_payment_reference_key_check" CHECK ("payment_reference_key" IS NOT DISTINCT FROM regexp_replace(lower("payment_reference"), '[^a-z0-9]', '', 'g')),
  ADD CONSTRAINT "credit_settlement_requests_ticket_ref_check" CHECK ("ticket_ref" ~ '^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$' AND "ticket_ref" !~ '([0-9][._#/-]*){12}'),
  ADD CONSTRAINT "credit_settlement_requests_status_check" CHECK ("status" IN ('settled', 'pending', 'approved', 'rejected', 'expired')),
  ADD CONSTRAINT "credit_settlement_requests_approval_reason_check" CHECK (("status" = 'settled') = ("approval_reason" IS NULL) AND ("approval_reason" IS NULL OR "approval_reason" IN ('issue-cap', 'daily-cap'))),
  ADD CONSTRAINT "credit_settlement_requests_expires_at_check" CHECK (("status" = 'settled') = ("expires_at" IS NULL) AND ("expires_at" IS NULL OR "expires_at" > "requested_at")),
  ADD CONSTRAINT "credit_settlement_requests_decided_at_check" CHECK (("status" IN ('approved', 'rejected', 'expired')) = ("decided_at" IS NOT NULL)),
  ADD CONSTRAINT "credit_settlement_requests_decided_by_check" CHECK (("status" IN ('approved', 'rejected')) = ("decided_by_account_id" IS NOT NULL)),
  -- Maker-checker: the admin who asked never decides.
  ADD CONSTRAINT "credit_settlement_requests_maker_checker_check" CHECK ("decided_by_account_id" IS NULL OR "decided_by_account_id" <> "requested_by_account_id"),
  ADD CONSTRAINT "credit_settlement_requests_decision_reason_check" CHECK (("status" = 'rejected') = ("decision_reason_code" IS NOT NULL) AND ("decision_reason_code" IS NULL OR "decision_reason_code" IN ('no-agreement', 'payment-not-found', 'wrong-details', 'duplicate', 'policy'))),
  ADD CONSTRAINT "credit_settlement_requests_idempotency_key_check" CHECK ("idempotency_key" ~ '^[A-Za-z0-9._:-]{8,128}$'),
  ADD CONSTRAINT "credit_settlement_requests_fingerprint_check" CHECK ("fingerprint" ~ '^[0-9a-f]{64}$');

-- The settlements of the release before, all of them done at once. Their day is the UTC day: only
-- the day of the migration itself is ever counted, and in Brisbane a settlement before 10 am of that
-- day is not. A payment named twice stops the migration.
INSERT INTO "wallet"."credit_settlement_requests" (
  "id", "market_id", "tenant_id", "wallet_account_id", "customer_account_id", "currency",
  "promo_minor", "refund_minor", "refund_outcome", "payment_reference", "payment_reference_key",
  "ticket_ref", "status", "requested_by_account_id", "requested_at", "local_day",
  "idempotency_key", "fingerprint")
SELECT s."id", s."market_id", s."tenant_id", s."wallet_account_id", s."customer_account_id", s."currency",
       s."promo_minor", s."refund_minor", s."refund_outcome", s."payment_reference",
       regexp_replace(lower(s."payment_reference"), '[^a-z0-9]', '', 'g'),
       s."ticket_ref", 'settled', s."settled_by_account_id", s."settled_at", (s."settled_at" AT TIME ZONE 'UTC')::date,
       s."idempotency_key", s."fingerprint"
  FROM "wallet"."credit_settlements" s;

CREATE TRIGGER "credit_settlement_requests_no_delete" BEFORE DELETE ON "wallet"."credit_settlement_requests"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."reject_mutation"();
CREATE TRIGGER "credit_settlement_requests_no_truncate" BEFORE TRUNCATE ON "wallet"."credit_settlement_requests"
  FOR EACH STATEMENT EXECUTE FUNCTION "wallet"."reject_mutation"();

-- Hand-written: a request is born `settled` or `pending`, and not while the Market's wallet is off
-- (the switch row read FOR SHARE, as the journals' fence).
CREATE FUNCTION "wallet"."guard_settlement_request_insert"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  current_status text;
BEGIN
  IF NEW."status" NOT IN ('settled', 'pending') THEN
    RAISE EXCEPTION 'wallet.credit_settlement_requests: a request is born settled or pending'
      USING ERRCODE = 'restrict_violation';
  END IF;
  SELECT s."status" INTO current_status FROM "wallet"."market_settings" s
   WHERE s."market_id" = NEW."market_id" FOR SHARE;
  IF COALESCE(current_status, 'off') = 'off' THEN
    RAISE EXCEPTION 'wallet.market_status: off refuses a settlement request'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "credit_settlement_requests_guard_insert" BEFORE INSERT ON "wallet"."credit_settlement_requests"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."guard_settlement_request_insert"();

-- Hand-written: a pending request is decided once; only the decision's columns change. An update that
-- changes nothing (the row lock) is let through.
CREATE FUNCTION "wallet"."guard_settlement_request_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'decided_by_account_id' - 'decided_at' - 'decision_reason_code')
     <> (to_jsonb(OLD) - 'status' - 'decided_by_account_id' - 'decided_at' - 'decision_reason_code') THEN
    RAISE EXCEPTION 'wallet.credit_settlement_requests: only the decision may change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" <> 'pending' OR NEW."status" NOT IN ('approved', 'rejected', 'expired') THEN
    RAISE EXCEPTION 'wallet.credit_settlement_requests: only a pending request is decided, once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "credit_settlement_requests_guard_update" BEFORE UPDATE ON "wallet"."credit_settlement_requests"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."guard_settlement_request_update"();

-- Hand-written, checked at COMMIT, both ways: a request is `settled` or `approved` exactly when a
-- settlement with its id was carried out, and the two say the same. So no settlement goes past the
-- second admin. That a request at once stays under the caps is kept by the application.
CREATE FUNCTION "wallet"."check_settlement_request"() RETURNS trigger LANGUAGE plpgsql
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
CREATE CONSTRAINT TRIGGER "credit_settlement_requests_check" AFTER INSERT OR UPDATE ON "wallet"."credit_settlement_requests"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "wallet"."check_settlement_request"();
CREATE CONSTRAINT TRIGGER "credit_settlements_request_check" AFTER INSERT ON "wallet"."credit_settlements"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "wallet"."check_settlement_request"();

-- Written once and decided once; nothing is ever deleted.
GRANT SELECT, INSERT, UPDATE ("status", "decided_by_account_id", "decided_at", "decision_reason_code") ON TABLE "wallet"."credit_settlement_requests" TO "mondapac_app";

-- As 20261025130000 wrote it, and a posting is refused once its journal is committed. It compares
-- transaction ids, so a wallet unit must not write a journal inside a savepoint (as the hold lots).
CREATE OR REPLACE FUNCTION "wallet"."guard_posting_insert"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  journal_wallet uuid;
  same_unit boolean;
  account_kind text;
  account_currency text;
BEGIN
  SELECT j."wallet_account_id", j."xmin"::text = pg_current_xact_id()::xid::text
    INTO journal_wallet, same_unit FROM "wallet"."journals" j
   WHERE j."market_id" = NEW."market_id" AND j."id" = NEW."journal_id";
  -- No journal: the foreign key says so.
  IF NOT same_unit THEN
    RAISE EXCEPTION 'wallet.postings: journal % is closed', NEW."journal_id"
      USING ERRCODE = 'check_violation';
  END IF;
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
