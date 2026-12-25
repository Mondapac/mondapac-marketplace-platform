-- Marketing 3.1a (= membership 4.1): the credit an order spent goes back to the customer when the
-- order is refunded or cannot be confirmed. A new journal kind, `return`, names the captured hold
-- (`hold_id`) and moves credit from order clearing back to the wallet. No new lot is made: the
-- credit goes back into the lots the hold took it from, so the source and the expiry stay as they
-- were. The part of a lot that has expired meanwhile goes to breakage income and the lot is not
-- raised. `hold_returns` says how much of which lot each return gave back; insert-only.
-- The CHECKs are only widened, so every existing row fits. A plain ADD is safe: the wallet is off in
-- every Market, so `journals` is empty or tiny.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "wallet"."journals"
  DROP CONSTRAINT "journals_kind_check",
  DROP CONSTRAINT "journals_hold_check",
  ADD CONSTRAINT "journals_kind_check" CHECK ("kind" IN ('grant-promo', 'grant-refund', 'hold', 'capture', 'release', 'expire', 'clawback', 'return', 'reverse')),
  -- A hold, a capture, a release and a return name their hold; no other kind does.
  ADD CONSTRAINT "journals_hold_check" CHECK (("kind" IN ('hold', 'capture', 'release', 'return')) = ("hold_id" IS NOT NULL));

-- CreateTable
CREATE TABLE "wallet"."hold_returns" (
    "journal_id" UUID NOT NULL,
    "hold_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "expired" BOOLEAN NOT NULL,

    CONSTRAINT "hold_returns_pkey" PRIMARY KEY ("market_id","journal_id","lot_id")
);

-- CreateIndex
CREATE INDEX "hold_returns_market_id_hold_id_idx" ON "wallet"."hold_returns"("market_id", "hold_id");

-- CreateIndex
CREATE INDEX "hold_returns_market_id_lot_id_idx" ON "wallet"."hold_returns"("market_id", "lot_id");

-- AddForeignKey
ALTER TABLE "wallet"."hold_returns" ADD CONSTRAINT "hold_returns_market_id_journal_id_fkey" FOREIGN KEY ("market_id", "journal_id") REFERENCES "wallet"."journals"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "wallet"."hold_returns" ADD CONSTRAINT "hold_returns_market_id_hold_id_lot_id_fkey" FOREIGN KEY ("market_id", "hold_id", "lot_id") REFERENCES "wallet"."hold_lots"("market_id", "hold_id", "lot_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "wallet"."hold_returns"
  ADD CONSTRAINT "hold_returns_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "hold_returns_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "hold_returns_amount_check" CHECK ("amount_minor" > 0);

CREATE TRIGGER "hold_returns_no_update" BEFORE UPDATE ON "wallet"."hold_returns"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."reject_mutation"();
CREATE TRIGGER "hold_returns_no_delete" BEFORE DELETE ON "wallet"."hold_returns"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."reject_mutation"();
CREATE TRIGGER "hold_returns_no_truncate" BEFORE TRUNCATE ON "wallet"."hold_returns"
  FOR EACH STATEMENT EXECUTE FUNCTION "wallet"."reject_mutation"();

-- Hand-written: a return row belongs to the `return` journal of the same captured hold, written in
-- this transaction, and says `expired` exactly as the database clock does (like guard_lot_update).
-- It locks the wallet's balance row, so two returns of one wallet run one after the other and the
-- cap below reads what the other one committed.
CREATE FUNCTION "wallet"."guard_hold_return_insert"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  wallet_id uuid;
BEGIN
  SELECT h."wallet_account_id" INTO wallet_id
    FROM "wallet"."holds" h JOIN "wallet"."journals" j
      ON j."market_id" = h."market_id" AND j."hold_id" = h."id"
     AND j."wallet_account_id" = h."wallet_account_id" AND j."order_id" = h."order_id"
   WHERE h."market_id" = NEW."market_id" AND h."id" = NEW."hold_id" AND h."status" = 'captured'
     AND j."id" = NEW."journal_id" AND j."kind" = 'return'
     AND j."xmin"::text = pg_current_xact_id()::xid::text;
  IF wallet_id IS NULL THEN
    RAISE EXCEPTION 'wallet.hold_returns: a return is written with the return journal of its captured hold'
      USING ERRCODE = 'restrict_violation';
  END IF;
  PERFORM 1 FROM "wallet"."balances" b
   WHERE b."market_id" = NEW."market_id" AND b."wallet_account_id" = wallet_id FOR UPDATE;
  IF NEW."expired" IS DISTINCT FROM (
    SELECT l."expires_at" IS NOT NULL AND l."expires_at" <= now() FROM "wallet"."lots" l
     WHERE l."market_id" = NEW."market_id" AND l."id" = NEW."lot_id"
  ) THEN
    RAISE EXCEPTION 'wallet.hold_returns: expired is not what the lot says'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "hold_returns_guard_insert" BEFORE INSERT ON "wallet"."hold_returns"
  FOR EACH ROW EXECUTE FUNCTION "wallet"."guard_hold_return_insert"();

-- Hand-written, checked at COMMIT: for every return journal, the wallet gets exactly its rows that
-- had not expired, breakage income exactly those that had, and order clearing pays the sum; and no
-- lot of a hold ever gets back more than the hold took from it.
CREATE FUNCTION "wallet"."check_hold_return"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  target uuid;
  valid_part numeric;
  expired_part numeric;
  bad integer;
BEGIN
  IF TG_TABLE_NAME = 'journals' THEN target := NEW."id"; ELSE target := NEW."journal_id"; END IF;
  SELECT COALESCE(SUM(hr."amount_minor") FILTER (WHERE NOT hr."expired"), 0),
         COALESCE(SUM(hr."amount_minor") FILTER (WHERE hr."expired"), 0)
    INTO valid_part, expired_part
    FROM "wallet"."hold_returns" hr
   WHERE hr."market_id" = NEW."market_id" AND hr."journal_id" = target;
  SELECT COUNT(*) INTO bad FROM (
    SELECT a."kind", SUM(p."amount_minor") AS total
      FROM "wallet"."postings" p JOIN "wallet"."accounts" a
        ON a."market_id" = p."market_id" AND a."id" = p."account_id"
     WHERE p."market_id" = NEW."market_id" AND p."journal_id" = target
     GROUP BY a."kind"
  ) legs FULL JOIN (
    SELECT * FROM (VALUES ('credit_liability', valid_part), ('breakage_income', expired_part),
                          ('order_clearing', -(valid_part + expired_part))) v("kind", "total")
     WHERE v."total" <> 0
  ) wanted ON wanted."kind" = legs."kind"
   WHERE legs."total" IS DISTINCT FROM wanted."total";
  IF valid_part + expired_part <= 0 OR bad > 0 THEN
    RAISE EXCEPTION 'wallet.journal %: the legs of a return are not what its lots got back', target
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'hold_returns' AND (
    SELECT SUM(hr."amount_minor") FROM "wallet"."hold_returns" hr
     WHERE hr."market_id" = NEW."market_id" AND hr."hold_id" = NEW."hold_id" AND hr."lot_id" = NEW."lot_id"
  ) > (
    SELECT hl."amount_minor" FROM "wallet"."hold_lots" hl
     WHERE hl."market_id" = NEW."market_id" AND hl."hold_id" = NEW."hold_id" AND hl."lot_id" = NEW."lot_id"
  ) THEN
    RAISE EXCEPTION 'wallet.hold %: lot % got back more than the hold took', NEW."hold_id", NEW."lot_id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;

CREATE CONSTRAINT TRIGGER "hold_returns_check" AFTER INSERT ON "wallet"."hold_returns"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "wallet"."check_hold_return"();
CREATE CONSTRAINT TRIGGER "journals_return_check" AFTER INSERT ON "wallet"."journals"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."kind" = 'return')
  EXECUTE FUNCTION "wallet"."check_hold_return"();

-- As 20261025130000 wrote it, and a lot may also rise by a return written in this transaction.
CREATE OR REPLACE FUNCTION "wallet"."guard_lot_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  outstanding numeric;
  returned numeric;
BEGIN
  IF (to_jsonb(NEW) - 'remaining_minor') <> (to_jsonb(OLD) - 'remaining_minor') THEN
    RAISE EXCEPTION 'wallet.lots: only remaining_minor may change' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."remaining_minor" > OLD."remaining_minor" THEN
    IF NOT EXISTS (
      SELECT 1 FROM "wallet"."hold_lots" hl JOIN "wallet"."holds" h
          ON h."market_id" = hl."market_id" AND h."id" = hl."hold_id"
       WHERE hl."market_id" = NEW."market_id" AND hl."lot_id" = NEW."id"
         AND h."status" IN ('released', 'expired')
    ) AND NOT EXISTS (
      SELECT 1 FROM "wallet"."hold_returns" hr
       WHERE hr."market_id" = NEW."market_id" AND hr."lot_id" = NEW."id" AND NOT hr."expired"
         AND hr."xmin"::text = pg_current_xact_id()::xid::text
    ) THEN
      RAISE EXCEPTION 'wallet.lots: remaining_minor only decreases' USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT COALESCE(SUM(hl."amount_minor"), 0) INTO outstanding
      FROM "wallet"."hold_lots" hl JOIN "wallet"."holds" h
        ON h."market_id" = hl."market_id" AND h."id" = hl."hold_id"
     WHERE hl."market_id" = NEW."market_id" AND hl."lot_id" = NEW."id"
       AND h."status" IN ('held', 'captured');
    SELECT COALESCE(SUM(hr."amount_minor"), 0) INTO returned
      FROM "wallet"."hold_returns" hr
     WHERE hr."market_id" = NEW."market_id" AND hr."lot_id" = NEW."id" AND NOT hr."expired";
    IF NEW."remaining_minor" + outstanding - returned > NEW."original_minor" THEN
      RAISE EXCEPTION 'wallet.lots: restore exceeds what the holds took' USING ERRCODE = 'restrict_violation';
    END IF;
    -- Expired promo credit does not come back, unless this same transaction is releasing a hold
    -- that took from the lot (the next sweep expires the restored credit again).
    IF NEW."expires_at" IS NOT NULL AND NEW."expires_at" <= now() AND NOT EXISTS (
      SELECT 1 FROM "wallet"."hold_lots" hl JOIN "wallet"."holds" h
          ON h."market_id" = hl."market_id" AND h."id" = hl."hold_id"
       WHERE hl."market_id" = NEW."market_id" AND hl."lot_id" = NEW."id"
         AND h."status" IN ('released', 'expired')
         AND h."xmin"::text = pg_current_xact_id()::xid::text
    ) THEN
      RAISE EXCEPTION 'wallet.lots: expired credit does not come back' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

-- As 20261117150000 wrote it, with the credit that returns gave back; it runs for a return row too.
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
    -- like guard_lot_update); a clawback names a promo lot of its own wallet. Both move credit off
    -- the wallet, never onto it.
    IF NOT EXISTS (
      SELECT 1 FROM "wallet"."lots" l
       WHERE l."market_id" = NEW."market_id" AND l."id" = NEW."lot_id"
         AND l."wallet_account_id" = NEW."wallet_account_id"
         AND l."source" = 'promo' AND (NEW."kind" = 'clawback' OR l."expires_at" <= now())
    ) THEN
      RAISE EXCEPTION 'wallet.journal %: % names no fitting promo lot of its wallet', NEW."id", NEW."kind"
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
       AND j."kind" IN ('expire', 'clawback')
       AND p."account_id" = lot."wallet_account_id";
    -- Credit of a captured hold given back to the lot. The part of a lot that had expired by then
    -- went to breakage income and never came back to the lot, so it is not counted here.
    SELECT COALESCE(SUM(hr."amount_minor"), 0) INTO returned
      FROM "wallet"."hold_returns" hr
     WHERE hr."market_id" = NEW."market_id" AND hr."lot_id" = lot."id" AND NOT hr."expired";
    IF lot."original_minor" - lot."remaining_minor" <> taken - returned + expired THEN
      RAISE EXCEPTION 'wallet.lot %: original % remaining %, but holds took %, returns gave back % and expiry or clawback moved %',
        lot."id", lot."original_minor", lot."remaining_minor", taken, returned, expired
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NULL;
END; $$;

CREATE CONSTRAINT TRIGGER "hold_returns_ledger" AFTER INSERT ON "wallet"."hold_returns"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "wallet"."check_lot_ledger"();

-- As 20261117150000 wrote it, and a return goes through in every state.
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
     OR (current_status = 'paused' AND NEW."kind" IN ('capture', 'release', 'expire', 'clawback'))
     OR (current_status = 'frozen' AND NEW."kind" IN ('release', 'expire', 'clawback')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'wallet.market_status: % refuses a % journal', current_status, NEW."kind"
    USING ERRCODE = 'restrict_violation';
END; $$;

GRANT SELECT, INSERT ON TABLE "wallet"."hold_returns" TO "mondapac_app";
