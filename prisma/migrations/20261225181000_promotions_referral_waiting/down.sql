-- Reverses 20261225181000_promotions_referral_waiting. A referral that waits for the return period
-- goes back to PENDING, or EXPIRED when its window has ended: the version before this one decides at
-- a delivery and that one has passed, so its reward has to be given by hand. The orders of refused
-- referrals that were never held are lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "promotions"."referrals" DISABLE TRIGGER "referrals_transition";
ALTER TABLE "promotions"."referrals"
  DROP CONSTRAINT "referrals_hold_check",
  DROP CONSTRAINT "referrals_decision_check",
  DROP CONSTRAINT "referrals_due_check",
  DROP CONSTRAINT "referrals_status_check";
UPDATE "promotions"."referrals"
  SET "status" = CASE WHEN "expires_at" <= now() THEN 'EXPIRED' ELSE 'PENDING' END,
      "decided_at" = CASE WHEN "expires_at" <= now() THEN now() END,
      "due_at" = NULL, "qualifying_order_id" = NULL, "qualifying_seller_order_id" = NULL
  WHERE "status" = 'WAITING';
UPDATE "promotions"."referrals" SET "qualifying_order_id" = NULL, "qualifying_seller_order_id" = NULL
  WHERE "status" = 'REJECTED' AND "held_at" IS NULL AND "qualifying_order_id" IS NOT NULL;
ALTER TABLE "promotions"."referrals" ENABLE TRIGGER "referrals_transition";

DROP INDEX "promotions"."referrals_due_idx";
CREATE OR REPLACE FUNCTION "promotions"."guard_referral_transition"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  look CONSTANT TEXT[] := ARRAY['checked_at', 'check_reasons', 'release_requested_at', 'release_requested_by_account_id'];
  decision CONSTANT TEXT[] := ARRAY['status', 'reject_reason', 'decided_at', 'decided_by_account_id', 'cost_minor'];
  hold CONSTANT TEXT[] := ARRAY['held_at', 'hold_reasons', 'qualifying_order_id', 'qualifying_seller_order_id'];
BEGIN
  IF (OLD."status" = 'PENDING' AND NEW."status" IN ('HELD', 'QUALIFIED', 'REJECTED', 'EXPIRED')
      AND (NEW."held_at" IS NULL OR NEW."status" = 'HELD')
      AND (to_jsonb(NEW) - (decision || hold)) = (to_jsonb(OLD) - (decision || hold)))
     OR (OLD."status" = 'HELD' AND NEW."status" = 'HELD'
      AND (to_jsonb(NEW) - look) = (to_jsonb(OLD) - look))
     OR (OLD."status" = 'HELD' AND NEW."status" IN ('QUALIFIED', 'REJECTED')
      AND (to_jsonb(NEW) - (decision || look)) = (to_jsonb(OLD) - (decision || look))) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.referrals: % -> % is not allowed', OLD."status", NEW."status"
    USING ERRCODE = 'restrict_violation';
END; $$;
ALTER TABLE "promotions"."referrals"
  ADD CONSTRAINT "referrals_status_check" CHECK ("status" IN ('PENDING', 'HELD', 'QUALIFIED', 'REJECTED', 'EXPIRED')),
  ADD CONSTRAINT "referrals_decision_check" CHECK (
    ("status" IN ('PENDING', 'HELD')) = ("decided_at" IS NULL)
    AND ("status" IN ('HELD', 'QUALIFIED') OR "held_at" IS NOT NULL) = ("qualifying_seller_order_id" IS NOT NULL)
    AND ("qualifying_seller_order_id" IS NULL) = ("qualifying_order_id" IS NULL)),
  ADD CONSTRAINT "referrals_hold_check" CHECK (
    ("held_at" IS NOT NULL) = (cardinality("hold_reasons") > 0)
    AND ("status" <> 'HELD' OR "held_at" IS NOT NULL)
    AND ("status" NOT IN ('PENDING', 'EXPIRED') OR "held_at" IS NULL)
    AND array_position("hold_reasons", NULL) IS NULL
    AND "hold_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE']::TEXT[]),
  DROP COLUMN "due_at";
