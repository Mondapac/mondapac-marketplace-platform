-- The reward of a friend referral waits for the end of the return period of the friend's order
-- (FE-20261225-referral-reward-after-refund-window): the status WAITING, and when the referral is
-- looked at again. Until now both rewards were given at the delivery, so an order returned the next
-- day had already paid them.
-- Additive: the version before this one never writes WAITING, and leaves a WAITING row alone.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "promotions"."referrals"
  ADD COLUMN "due_at" TIMESTAMPTZ(6),
  DROP CONSTRAINT "referrals_status_check",
  ADD CONSTRAINT "referrals_status_check" CHECK ("status" IN ('PENDING', 'WAITING', 'HELD', 'QUALIFIED', 'REJECTED', 'EXPIRED')),
  ADD CONSTRAINT "referrals_due_check" CHECK (("status" = 'WAITING') = ("due_at" IS NOT NULL)),
  DROP CONSTRAINT "referrals_decision_check",
  -- The seller order: the one that qualified the referral, or the one it waits or was held for. One
  -- refused by the system keeps the order it had waited for.
  ADD CONSTRAINT "referrals_decision_check" CHECK (
    ("status" IN ('PENDING', 'WAITING', 'HELD')) = ("decided_at" IS NULL)
    AND ("qualifying_seller_order_id" IS NOT NULL OR ("status" NOT IN ('WAITING', 'HELD', 'QUALIFIED') AND "held_at" IS NULL))
    AND ("qualifying_seller_order_id" IS NULL OR "status" NOT IN ('PENDING', 'EXPIRED'))
    AND ("qualifying_seller_order_id" IS NULL) = ("qualifying_order_id" IS NULL)),
  DROP CONSTRAINT "referrals_hold_check",
  ADD CONSTRAINT "referrals_hold_check" CHECK (
    ("held_at" IS NOT NULL) = (cardinality("hold_reasons") > 0)
    AND ("status" <> 'HELD' OR "held_at" IS NOT NULL)
    AND ("status" NOT IN ('PENDING', 'WAITING', 'EXPIRED') OR "held_at" IS NULL)
    AND array_position("hold_reasons", NULL) IS NULL
    AND "hold_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN', 'BUDGET_USED', 'REWARD_UNAVAILABLE']::TEXT[]);

-- The referrals whose wait is over, for the job that decides them, oldest first.
CREATE INDEX "referrals_due_idx" ON "promotions"."referrals" ("market_id", "due_at", "id") WHERE "status" = 'WAITING';

-- For every role: a pending referral waits for the return period of one order, or is held or decided
-- at once. A waiting one may wait longer, goes back to pending when the order was returned (it then
-- forgets the order), or is held or decided at that same order. The rest is as before: while a
-- referral is held only the last look at it and the wish to release it change; then a person's
-- decision ends it. Its people, its terms and its window never change.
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

GRANT UPDATE ("due_at") ON TABLE "promotions"."referrals" TO "mondapac_app";
