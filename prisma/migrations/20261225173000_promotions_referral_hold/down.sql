-- Reverses 20261225173000_promotions_referral_hold. A referral that waits for a person goes back to
-- PENDING, as the version before this one left it: it is compared again at the buyer's next order,
-- or expires. What a decided referral had been held for is lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "promotions"."referrals" DISABLE TRIGGER "referrals_transition";
ALTER TABLE "promotions"."referrals"
  DROP CONSTRAINT "referrals_hold_check",
  DROP CONSTRAINT "referrals_decision_check",
  DROP CONSTRAINT "referrals_status_check";
UPDATE "promotions"."referrals" SET "status" = 'PENDING' WHERE "status" = 'HELD';
UPDATE "promotions"."referrals" SET "qualifying_order_id" = NULL, "qualifying_seller_order_id" = NULL
  WHERE "held_at" IS NOT NULL AND "status" <> 'QUALIFIED';
ALTER TABLE "promotions"."referrals" ENABLE TRIGGER "referrals_transition";

DROP INDEX "promotions"."referrals_held_idx";
CREATE OR REPLACE FUNCTION "promotions"."guard_referral_transition"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."status" = 'PENDING' AND NEW."status" IN ('QUALIFIED', 'REJECTED', 'EXPIRED')
     AND NEW."id" = OLD."id"
     AND NEW."market_id" = OLD."market_id"
     AND NEW."tenant_id" = OLD."tenant_id"
     AND NEW."promotion_id" = OLD."promotion_id"
     AND NEW."referrer_account_id" = OLD."referrer_account_id"
     AND NEW."referee_account_id" = OLD."referee_account_id"
     AND NEW."created_at" = OLD."created_at"
     AND NEW."expires_at" = OLD."expires_at" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.referrals: % -> % is not allowed', OLD."status", NEW."status"
    USING ERRCODE = 'restrict_violation';
END; $$;
ALTER TABLE "promotions"."referrals"
  ADD CONSTRAINT "referrals_status_check" CHECK ("status" IN ('PENDING', 'QUALIFIED', 'REJECTED', 'EXPIRED')),
  ADD CONSTRAINT "referrals_decision_check" CHECK (
    ("status" = 'PENDING') = ("decided_at" IS NULL)
    AND ("status" = 'QUALIFIED') = ("qualifying_seller_order_id" IS NOT NULL)
    AND ("qualifying_seller_order_id" IS NULL) = ("qualifying_order_id" IS NULL)),
  DROP COLUMN "hold_reasons",
  DROP COLUMN "held_at";
