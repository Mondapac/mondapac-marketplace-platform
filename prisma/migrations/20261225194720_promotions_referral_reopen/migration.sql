-- A refused friend referral can be opened again, once, so that a person looks at it
-- (FE-20261226-referral-refused-reopen): who opened it, when, why, the support ticket and what it was
-- refused for. It goes back to HELD, with REOPENED among its hold reasons; paying it still takes a
-- person's release and the worker's check.
-- Additive: the version before this one never writes REOPENED, and treats such a row as any held one
-- (one payment card for both then still stops the release).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "promotions"."referrals"
  ADD COLUMN "reopened_at" TIMESTAMPTZ(6),
  ADD COLUMN "reopened_by_account_id" UUID,
  ADD COLUMN "reopened_from" TEXT,
  ADD COLUMN "reopen_reason" TEXT,
  ADD COLUMN "reopen_ticket_ref" TEXT,
  DROP CONSTRAINT "referrals_hold_check",
  ADD CONSTRAINT "referrals_hold_check" CHECK (
    ("held_at" IS NOT NULL) = (cardinality("hold_reasons") > 0)
    AND ("status" <> 'HELD' OR "held_at" IS NOT NULL)
    AND ("status" NOT IN ('PENDING', 'WAITING', 'EXPIRED') OR "held_at" IS NULL)
    AND array_position("hold_reasons", NULL) IS NULL
    AND "hold_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE', 'FRIENDS_SAME_ADDRESS', 'FRIENDS_SAME_PHONE', 'FRIENDS_SAME_CARD', 'FRIENDS_NOT_COMPARED', 'REOPENED']::TEXT[]),
  ADD CONSTRAINT "referrals_reopen_check" CHECK (
    num_nulls("reopened_at", "reopened_by_account_id", "reopened_from", "reopen_reason", "reopen_ticket_ref") IN (0, 5)
    AND ("reopened_at" IS NOT NULL) = ('REOPENED' = ANY ("hold_reasons"))
    AND ("reopened_at" IS NULL OR "held_at" = "reopened_at")
    AND ("reopened_from" IS NULL OR "reopened_from" IN ('SAME_HOUSEHOLD', 'SAME_PAYMENT', 'CAP_REACHED', 'BUDGET_EXHAUSTED', 'OTHER_SOURCE', 'NOT_GENUINE', 'ORDER_RETURNED'))
    AND ("reopen_reason" IS NULL OR "reopen_reason" IN ('SHARED_CARD', 'WRONG_DECISION', 'NEW_FACTS'))
    AND ("reopen_ticket_ref" IS NULL OR "reopen_ticket_ref" ~ '^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$'));

-- For every role, as before, and one more step: a refused referral that has its order is held again,
-- once. It keeps what it was held for before, and starts without a wish to release it.
CREATE OR REPLACE FUNCTION "promotions"."guard_referral_transition"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  look CONSTANT TEXT[] := ARRAY['checked_at', 'check_reasons', 'release_requested_at', 'release_requested_by_account_id'];
  decision CONSTANT TEXT[] := ARRAY['status', 'reject_reason', 'decided_at', 'decided_by_account_id', 'cost_minor'];
  purchase CONSTANT TEXT[] := ARRAY['qualifying_order_id', 'qualifying_seller_order_id'];
  hold CONSTANT TEXT[] := ARRAY['held_at', 'hold_reasons'];
  wait CONSTANT TEXT[] := ARRAY['status', 'due_at'];
  reopen CONSTANT TEXT[] := ARRAY['reopened_at', 'reopened_by_account_id', 'reopened_from', 'reopen_reason', 'reopen_ticket_ref'];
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
      AND (to_jsonb(NEW) - (decision || look)) = (to_jsonb(OLD) - (decision || look)))
     OR (OLD."status" = 'REJECTED' AND NEW."status" = 'HELD'
      AND OLD."reopened_at" IS NULL AND NEW."reopened_at" >= OLD."decided_at"
      AND NEW."reopened_from" = OLD."reject_reason"
      AND NEW."hold_reasons" = array_append(OLD."hold_reasons", 'REOPENED')
      AND NEW."release_requested_at" IS NULL
      AND (to_jsonb(NEW) - (decision || look || hold || reopen)) = (to_jsonb(OLD) - (decision || look || hold || reopen))) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.referrals: % -> % is not allowed', OLD."status", NEW."status"
    USING ERRCODE = 'restrict_violation';
END; $$;

GRANT UPDATE ("reopened_at", "reopened_by_account_id", "reopened_from", "reopen_reason", "reopen_ticket_ref") ON TABLE "promotions"."referrals" TO "mondapac_app";
