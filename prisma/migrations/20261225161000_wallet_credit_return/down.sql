-- Reverses 20261225161000_wallet_credit_return. A return journal would break the old checks and the
-- old lot ledger, so the down refuses while one exists.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "wallet"."journals" WHERE "kind" = 'return') THEN
    RAISE EXCEPTION 'wallet.journals: return journals exist';
  END IF;
END $$;

-- The functions as 20261117150000 and 20261025130000 wrote them.
CREATE OR REPLACE FUNCTION "wallet"."check_lot_ledger"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  lot_ids uuid[];
  lot record;
  taken numeric;
  expired numeric;
BEGIN
  IF TG_TABLE_NAME = 'lots' THEN
    lot_ids := ARRAY[NEW."id"];
  ELSIF TG_TABLE_NAME = 'hold_lots' THEN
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
    IF lot."original_minor" - lot."remaining_minor" <> taken + expired THEN
      RAISE EXCEPTION 'wallet.lot %: original % remaining %, but holds took % and expiry or clawback moved %',
        lot."id", lot."original_minor", lot."remaining_minor", taken, expired
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NULL;
END; $$;

CREATE OR REPLACE FUNCTION "wallet"."check_market_status"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  current_status text;
BEGIN
  SELECT s."status" INTO current_status FROM "wallet"."market_settings" s
   WHERE s."market_id" = NEW."market_id" FOR SHARE;
  current_status := COALESCE(current_status, 'off');
  IF current_status = 'active'
     OR (current_status = 'paused' AND NEW."kind" IN ('capture', 'release', 'expire', 'clawback'))
     OR (current_status = 'frozen' AND NEW."kind" IN ('release', 'expire', 'clawback')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'wallet.market_status: % refuses a % journal', current_status, NEW."kind"
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE OR REPLACE FUNCTION "wallet"."guard_lot_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  outstanding numeric;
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
    ) THEN
      RAISE EXCEPTION 'wallet.lots: remaining_minor only decreases' USING ERRCODE = 'restrict_violation';
    END IF;
    SELECT COALESCE(SUM(hl."amount_minor"), 0) INTO outstanding
      FROM "wallet"."hold_lots" hl JOIN "wallet"."holds" h
        ON h."market_id" = hl."market_id" AND h."id" = hl."hold_id"
     WHERE hl."market_id" = NEW."market_id" AND hl."lot_id" = NEW."id"
       AND h."status" IN ('held', 'captured');
    IF NEW."remaining_minor" + outstanding > NEW."original_minor" THEN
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

DROP TRIGGER "journals_return_check" ON "wallet"."journals";
DROP TABLE "wallet"."hold_returns";
DROP FUNCTION "wallet"."check_hold_return"();
DROP FUNCTION "wallet"."guard_hold_return_insert"();

ALTER TABLE "wallet"."journals"
  DROP CONSTRAINT "journals_kind_check",
  DROP CONSTRAINT "journals_hold_check",
  ADD CONSTRAINT "journals_kind_check" CHECK ("kind" IN ('grant-promo', 'grant-refund', 'hold', 'capture', 'release', 'expire', 'clawback', 'reverse')),
  ADD CONSTRAINT "journals_hold_check" CHECK (("kind" IN ('hold', 'capture', 'release')) = ("hold_id" IS NOT NULL));
