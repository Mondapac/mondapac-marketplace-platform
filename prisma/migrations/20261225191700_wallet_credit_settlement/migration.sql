-- FE-20261227-settle-store-credit-before-deletion: an admin settles all the store credit a customer
-- has left, with the customer's agreement, so that the balance no longer blocks the deletion of the
-- account. A new journal kind, `settle`, empties one lot (`lot_id`) and names its settlement
-- (`settlement_id`). Promotional credit, and credit from refunds that the customer gives up, goes to
-- breakage income, as an expiry does; credit from refunds that was paid back outside the wallet goes
-- to refund clearing. `credit_settlements` says who settled what, for which support ticket.
-- The CHECKs are only widened and the new column is null everywhere, so every existing row fits.
-- `journals` is small (store credit has only just begun), so a plain ADD holds its lock for a moment.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "wallet"."credit_settlements" (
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
    "ticket_ref" TEXT NOT NULL,
    "settled_by_account_id" UUID NOT NULL,
    "settled_at" TIMESTAMPTZ(6) NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,

    CONSTRAINT "credit_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "credit_settlements_market_id_id_key" ON "wallet"."credit_settlements"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_settlements_market_id_idempotency_key_key" ON "wallet"."credit_settlements"("market_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "credit_settlements_market_id_wallet_account_id_idx" ON "wallet"."credit_settlements"("market_id", "wallet_account_id");

-- AddForeignKey
ALTER TABLE "wallet"."credit_settlements" ADD CONSTRAINT "credit_settlements_market_id_wallet_account_id_currency_fkey" FOREIGN KEY ("market_id", "wallet_account_id", "currency") REFERENCES "wallet"."accounts"("market_id", "id", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "wallet"."credit_settlements"
  ADD CONSTRAINT "credit_settlements_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "credit_settlements_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "credit_settlements_amounts_check" CHECK ("promo_minor" >= 0 AND "refund_minor" >= 0 AND "promo_minor" + "refund_minor" > 0),
  -- Credit from refunds is paid back or given up; promotional credit has no such choice.
  ADD CONSTRAINT "credit_settlements_refund_outcome_check" CHECK (("refund_minor" > 0) = ("refund_outcome" IS NOT NULL) AND ("refund_outcome" IS NULL OR "refund_outcome" IN ('paid-back', 'given-up'))),
  -- Named exactly when money was paid back. A reference has a letter and no long run of digits, so
  -- a card or bank account number is refused.
  ADD CONSTRAINT "credit_settlements_payment_reference_check" CHECK ((COALESCE("refund_outcome", '') = 'paid-back') = ("payment_reference" IS NOT NULL) AND ("payment_reference" IS NULL OR ("payment_reference" ~ '^[A-Za-z0-9][A-Za-z0-9._#/-]{2,63}$' AND "payment_reference" ~ '[A-Za-z]' AND "payment_reference" !~ '([0-9][._#/-]*){12}'))),
  ADD CONSTRAINT "credit_settlements_ticket_ref_check" CHECK ("ticket_ref" ~ '^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$' AND "ticket_ref" !~ '([0-9][._#/-]*){12}'),
  ADD CONSTRAINT "credit_settlements_idempotency_key_check" CHECK ("idempotency_key" ~ '^[A-Za-z0-9._:-]{8,128}$'),
  ADD CONSTRAINT "credit_settlements_fingerprint_check" CHECK ("fingerprint" ~ '^[0-9a-f]{64}$');

CREATE TRIGGER "credit_settlements_no_update" BEFORE UPDATE ON "wallet"."credit_settlements"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."reject_mutation"();
CREATE TRIGGER "credit_settlements_no_delete" BEFORE DELETE ON "wallet"."credit_settlements"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."reject_mutation"();
CREATE TRIGGER "credit_settlements_no_truncate" BEFORE TRUNCATE ON "wallet"."credit_settlements"
  FOR EACH STATEMENT EXECUTE FUNCTION "wallet"."reject_mutation"();

ALTER TABLE "wallet"."journals"
  ADD COLUMN "settlement_id" UUID,
  DROP CONSTRAINT "journals_kind_check",
  DROP CONSTRAINT "journals_lot_check",
  ADD CONSTRAINT "journals_kind_check" CHECK ("kind" IN ('grant-promo', 'grant-refund', 'hold', 'capture', 'release', 'expire', 'clawback', 'return', 'settle', 'reverse')),
  -- An expiry, a clawback and a settlement name their lot; no other kind does.
  ADD CONSTRAINT "journals_lot_check" CHECK (("kind" IN ('expire', 'clawback', 'settle')) = ("lot_id" IS NOT NULL)),
  ADD CONSTRAINT "journals_settlement_check" CHECK (("kind" = 'settle') = ("settlement_id" IS NOT NULL));

-- Hand-written: only the journals of settlements, a handful, are in the index.
CREATE INDEX "journals_market_id_settlement_id_idx" ON "wallet"."journals"("market_id", "settlement_id") WHERE "settlement_id" IS NOT NULL;

-- AddForeignKey
ALTER TABLE "wallet"."journals" ADD CONSTRAINT "journals_market_id_settlement_id_fkey" FOREIGN KEY ("market_id", "settlement_id") REFERENCES "wallet"."credit_settlements"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written, checked at COMMIT: the journals of a settlement are of its own wallet, take exactly
-- the amounts it says from promotional and from refund lots, and pay them where it says. A journal
-- added to a settlement later would break the sums. That the wallet is emptied (all or nothing) and
-- that no posting is added to a committed journal later is kept by the application, as for every kind.
CREATE FUNCTION "wallet"."check_credit_settlement"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  target uuid;
  s record;
  bad integer;
BEGIN
  IF TG_TABLE_NAME = 'journals' THEN target := NEW."settlement_id"; ELSE target := NEW."id"; END IF;
  SELECT cs."wallet_account_id", cs."customer_account_id", cs."promo_minor", cs."refund_minor", cs."refund_outcome"
    INTO s FROM "wallet"."credit_settlements" cs
   WHERE cs."market_id" = NEW."market_id" AND cs."id" = target;
  IF NOT EXISTS (
    SELECT 1 FROM "wallet"."accounts" a
     WHERE a."market_id" = NEW."market_id" AND a."id" = s."wallet_account_id"
       AND a."customer_account_id" = s."customer_account_id"
  ) OR EXISTS (
    SELECT 1 FROM "wallet"."journals" j
     WHERE j."market_id" = NEW."market_id" AND j."settlement_id" = target
       AND j."wallet_account_id" IS DISTINCT FROM s."wallet_account_id"
  ) THEN
    RAISE EXCEPTION 'wallet.settlement %: not the wallet of its customer', target
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT COUNT(*) INTO bad FROM (
    SELECT l."source", a."kind", SUM(p."amount_minor") AS total
      FROM "wallet"."journals" j
      JOIN "wallet"."lots" l ON l."market_id" = j."market_id" AND l."id" = j."lot_id"
      JOIN "wallet"."postings" p ON p."market_id" = j."market_id" AND p."journal_id" = j."id"
      JOIN "wallet"."accounts" a ON a."market_id" = p."market_id" AND a."id" = p."account_id"
     WHERE j."market_id" = NEW."market_id" AND j."settlement_id" = target
     GROUP BY l."source", a."kind"
  ) legs FULL JOIN (
    SELECT * FROM (VALUES
      ('promo', 'credit_liability', -s."promo_minor"),
      ('promo', 'breakage_income', s."promo_minor"),
      ('refund', 'credit_liability', -s."refund_minor"),
      ('refund', CASE WHEN s."refund_outcome" = 'paid-back' THEN 'refund_clearing' ELSE 'breakage_income' END, s."refund_minor")
    ) v("source", "kind", "total") WHERE v."total" <> 0
  ) wanted ON wanted."source" = legs."source" AND wanted."kind" = legs."kind"
   WHERE legs."total" IS DISTINCT FROM wanted."total";
  IF bad > 0 THEN
    RAISE EXCEPTION 'wallet.settlement %: its journals are not what it says', target
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;

CREATE CONSTRAINT TRIGGER "credit_settlements_check" AFTER INSERT ON "wallet"."credit_settlements"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "wallet"."check_credit_settlement"();
CREATE CONSTRAINT TRIGGER "journals_settlement_ledger" AFTER INSERT ON "wallet"."journals"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."kind" = 'settle')
  EXECUTE FUNCTION "wallet"."check_credit_settlement"();

-- As 20261225161000 wrote it, and a settlement empties a lot of either source.
CREATE OR REPLACE FUNCTION "wallet"."check_lot_ledger"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  lot_ids uuid[];
  lot record;
  taken numeric;
  expired numeric;
  returned numeric;
BEGIN
  IF TG_TABLE_NAME = 'lots' THEN
    lot_ids := ARRAY[NEW."id"];
  ELSIF TG_TABLE_NAME IN ('hold_lots', 'hold_returns') THEN
    lot_ids := ARRAY[NEW."lot_id"];
  ELSIF TG_TABLE_NAME = 'journals' THEN
    -- An expiry names an expired promo lot of its own wallet ("expired" by the database clock,
    -- like guard_lot_update); a clawback names a promo lot of its own wallet; a settlement names any
    -- lot of its own wallet. All move credit off the wallet, never onto it.
    IF NOT EXISTS (
      SELECT 1 FROM "wallet"."lots" l
       WHERE l."market_id" = NEW."market_id" AND l."id" = NEW."lot_id"
         AND l."wallet_account_id" = NEW."wallet_account_id"
         AND (NEW."kind" = 'settle'
              OR (l."source" = 'promo' AND (NEW."kind" = 'clawback' OR l."expires_at" <= now())))
    ) THEN
      RAISE EXCEPTION 'wallet.journal %: % names no fitting lot of its wallet', NEW."id", NEW."kind"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (SELECT COALESCE(SUM(p."amount_minor"), 0) FROM "wallet"."postings" p
         WHERE p."market_id" = NEW."market_id" AND p."journal_id" = NEW."id"
           AND p."account_id" = NEW."wallet_account_id") >= 0 THEN
      RAISE EXCEPTION 'wallet.journal %: an % takes credit off the wallet', NEW."id", NEW."kind"
        USING ERRCODE = 'check_violation';
    END IF;
    lot_ids := ARRAY[NEW."lot_id"];
  ELSE
    SELECT array_agg(hl."lot_id") INTO lot_ids FROM "wallet"."hold_lots" hl
     WHERE hl."market_id" = NEW."market_id" AND hl."hold_id" = NEW."id";
  END IF;
  FOR lot IN
    SELECT l."id", l."wallet_account_id", l."original_minor", l."remaining_minor"
      FROM "wallet"."lots" l
     WHERE l."market_id" = NEW."market_id" AND l."id" = ANY (lot_ids)
  LOOP
    SELECT COALESCE(SUM(hl."amount_minor"), 0) INTO taken
      FROM "wallet"."hold_lots" hl JOIN "wallet"."holds" h
        ON h."market_id" = hl."market_id" AND h."id" = hl."hold_id"
     WHERE hl."market_id" = NEW."market_id" AND hl."lot_id" = lot."id"
       AND h."status" IN ('held', 'captured');
    SELECT COALESCE(-SUM(p."amount_minor"), 0) INTO expired
      FROM "wallet"."journals" j JOIN "wallet"."postings" p
        ON p."market_id" = j."market_id" AND p."journal_id" = j."id"
     WHERE j."market_id" = NEW."market_id" AND j."lot_id" = lot."id"
       AND j."kind" IN ('expire', 'clawback', 'settle')
       AND p."account_id" = lot."wallet_account_id";
    -- Credit of a captured hold given back to the lot. The part of a lot that had expired by then
    -- went to breakage income and never came back to the lot, so it is not counted here.
    SELECT COALESCE(SUM(hr."amount_minor"), 0) INTO returned
      FROM "wallet"."hold_returns" hr
     WHERE hr."market_id" = NEW."market_id" AND hr."lot_id" = lot."id" AND NOT hr."expired";
    IF lot."original_minor" - lot."remaining_minor" <> taken - returned + expired THEN
      RAISE EXCEPTION 'wallet.lot %: original % remaining %, but holds took %, returns gave back % and expiry, clawback or settlement moved %',
        lot."id", lot."original_minor", lot."remaining_minor", taken, returned, expired
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NULL;
END; $$;

-- As 20261225161000 wrote it, and a settlement goes through in the states a clawback does.
CREATE OR REPLACE FUNCTION "wallet"."check_market_status"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  current_status text;
BEGIN
  SELECT s."status" INTO current_status FROM "wallet"."market_settings" s
   WHERE s."market_id" = NEW."market_id" FOR SHARE;
  current_status := COALESCE(current_status, 'off');
  -- Credit of a refunded order is owed to the customer whatever the switch says; while the wallet
  -- is not active it cannot be spent.
  IF NEW."kind" = 'return' THEN
    RETURN NEW;
  END IF;
  IF current_status = 'active'
     OR (current_status = 'paused' AND NEW."kind" IN ('capture', 'release', 'expire', 'clawback', 'settle'))
     OR (current_status = 'frozen' AND NEW."kind" IN ('release', 'expire', 'clawback', 'settle')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'wallet.market_status: % refuses a % journal', current_status, NEW."kind"
    USING ERRCODE = 'restrict_violation';
END; $$;

GRANT SELECT, INSERT ON TABLE "wallet"."credit_settlements" TO "mondapac_app";
