-- Reverses 20261225194720_promotions_referral_reopen. Refuses once a referral was opened again: who did
-- it and why would be lost, and a held one could not be told from the others.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

LOCK TABLE "promotions"."referrals" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."referrals" WHERE "reopened_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'promotions.referrals: a refused referral was opened again; keep this migration';
  END IF;
END; $$;

CREATE OR REPLACE FUNCTION "promotions"."guard_referral_transition"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  look CONSTANT TEXT[] := ARRAY['checked_at', 'check_reasons', 'release_requested_at', 'release_requested_by_account_id'];
  decision CONSTANT TEXT[] := ARRAY['status', 'reject_reason', 'decided_at', 'decided_by_account_id', 'cost_minor'];
  purchase CONSTANT TEXT[] := ARRAY['qualifying_order_id', 'qualifying_seller_order_id'];
  hold CONSTANT TEXT[] := ARRAY['held_at', 'hold_reasons'];
  wait CONSTANT TEXT[] := ARRAY['status', 'due_at'];
BEGIN
  IF (OLD."status" = 'PENDING' AND NEW."status" IN ('HELD', 'QUALIFIED', 'REJECTED', 'EXPIRED')
      AND (NEW."held_at" IS NULL OR NEW."status" = 'HELD')
      AND (to_jsonb(NEW) - (decision || hold || purchase)) = (to_jsonb(OLD) - (decision || hold || purchase)))
     OR (OLD."status" = 'PENDING' AND NEW."status" = 'WAITING'
      AND (to_jsonb(NEW) - (wait || purchase)) = (to_jsonb(OLD) - (wait || purchase)))
     OR (OLD."status" = 'WAITING' AND NEW."status" = 'WAITING'
      AND (to_jsonb(NEW) - 'due_at'::TEXT) = (to_jsonb(OLD) - 'due_at'::TEXT))
     OR (OLD."status" = 'WAITING' AND NEW."status" = 'PENDING'
      AND (to_jsonb(NEW) - (wait || purchase)) = (to_jsonb(OLD) - (wait || purchase)))
     OR (OLD."status" = 'WAITING' AND NEW."status" = 'EXPIRED'
      AND (to_jsonb(NEW) - (wait || purchase || decision)) = (to_jsonb(OLD) - (wait || purchase || decision)))
     OR (OLD."status" = 'WAITING' AND NEW."status" IN ('HELD', 'QUALIFIED', 'REJECTED')
      AND (NEW."held_at" IS NULL OR NEW."status" = 'HELD')
      AND (to_jsonb(NEW) - (wait || decision || hold)) = (to_jsonb(OLD) - (wait || decision || hold)))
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
  DROP CONSTRAINT "referrals_reopen_check",
  DROP CONSTRAINT "referrals_hold_check",
  ADD CONSTRAINT "referrals_hold_check" CHECK (
    ("held_at" IS NOT NULL) = (cardinality("hold_reasons") > 0)
    AND ("status" <> 'HELD' OR "held_at" IS NOT NULL)
    AND ("status" NOT IN ('PENDING', 'WAITING', 'EXPIRED') OR "held_at" IS NULL)
    AND array_position("hold_reasons", NULL) IS NULL
    AND "hold_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE', 'FRIENDS_SAME_ADDRESS', 'FRIENDS_SAME_PHONE', 'FRIENDS_SAME_CARD', 'FRIENDS_NOT_COMPARED']::TEXT[]),
  DROP COLUMN "reopened_at",
  DROP COLUMN "reopened_by_account_id",
  DROP COLUMN "reopened_from",
  DROP COLUMN "reopen_reason",
  DROP COLUMN "reopen_ticket_ref";
