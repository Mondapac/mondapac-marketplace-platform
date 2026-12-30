-- Reverses 20261225194710_promotions_credit_take_backs. The down refuses while a take-back is written:
-- its row is what the seller got back and what reporting subtracts.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- Before the look: a row that is being written is waited for and seen.
LOCK TABLE "promotions"."credit_clawbacks" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."credit_clawbacks" WHERE "take_back_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'promotions.credit_clawbacks: credit was taken back by an admin';
  END IF;
END $$;

-- The function as 20261117150002 wrote it.
CREATE OR REPLACE FUNCTION "promotions"."guard_clawback_transition"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."status" = 'PENDING' AND NEW."status" = 'DONE'
     AND NEW."id" = OLD."id" AND NEW."market_id" = OLD."market_id"
     AND NEW."tenant_id" = OLD."tenant_id" AND NEW."credit_id" = OLD."credit_id"
     AND NEW."refund_id" = OLD."refund_id" AND NEW."seq" = OLD."seq"
     AND NEW."amount_minor" = OLD."amount_minor" AND NEW."currency" = OLD."currency"
     AND NEW."created_at" = OLD."created_at" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.credit_clawbacks: % -> % is not allowed', OLD."status", NEW."status"
    USING ERRCODE = 'restrict_violation';
END; $$;

-- The index goes with its column.
ALTER TABLE "promotions"."credit_clawbacks"
  DROP CONSTRAINT "credit_clawbacks_source_check",
  DROP COLUMN "take_back_id",
  ALTER COLUMN "refund_id" SET NOT NULL;

COMMIT;
