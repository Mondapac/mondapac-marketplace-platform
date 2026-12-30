-- FE-20261226-store-credit-take-back-fraud, second part: a clawback of a credit is of a refund, as before, or of
-- an admin's take-back in the wallet (`wallet.credit-taken-back.v1`), after which the seller gets back
-- what the take-back took of a cashback the seller paid. One row per take-back; exactly one of the two.
-- Every existing row names its refund. The table is small, so the CHECK and the index read it in a moment.
-- A worker of the release before cannot read a row without a refund: no row of this kind is written
-- before the new panel is on, and every worker is new by then.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "promotions"."credit_clawbacks"
  ALTER COLUMN "refund_id" DROP NOT NULL,
  ADD COLUMN "take_back_id" UUID,
  ADD CONSTRAINT "credit_clawbacks_source_check" CHECK (num_nonnulls("refund_id", "take_back_id") = 1);

-- CreateIndex
CREATE UNIQUE INDEX "credit_clawbacks_market_id_take_back_id_key" ON "promotions"."credit_clawbacks"("market_id", "take_back_id");

-- As 20261117150002 wrote it; what a row is of never changes, whichever it is.
CREATE OR REPLACE FUNCTION "promotions"."guard_clawback_transition"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."status" = 'PENDING' AND NEW."status" = 'DONE'
     AND NEW."id" = OLD."id" AND NEW."market_id" = OLD."market_id"
     AND NEW."tenant_id" = OLD."tenant_id" AND NEW."credit_id" = OLD."credit_id"
     AND NEW."refund_id" IS NOT DISTINCT FROM OLD."refund_id"
     AND NEW."take_back_id" IS NOT DISTINCT FROM OLD."take_back_id" AND NEW."seq" = OLD."seq"
     AND NEW."amount_minor" = OLD."amount_minor" AND NEW."currency" = OLD."currency"
     AND NEW."created_at" = OLD."created_at" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.credit_clawbacks: % -> % is not allowed', OLD."status", NEW."status"
    USING ERRCODE = 'restrict_violation';
END; $$;
