-- Reverses 20261225177010_promotions_referral_program. It drops an empty table only.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Refuses once a program was published: buyers were promised what its versions say, and the version
-- before this one cannot read them.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "promotions"."referral_terms") THEN
    RAISE EXCEPTION 'promotions holds a published referral program: cannot go down';
  END IF;
  -- Without a program these come only from a referral a person decided.
  IF EXISTS (SELECT 1 FROM "promotions"."referrals" WHERE "decided_by_account_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'promotions holds referrals decided by a person: cannot go down';
  END IF;
END $$;

ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_budget_check",
  ADD CONSTRAINT "promotions_budget_check" CHECK ("funding" = 'SELLER' OR "budget_minor" IS NOT NULL);
DROP INDEX "promotions"."referrals_ever_held_idx";
DROP INDEX "promotions"."referrals_qualifying_order_idx";
DROP INDEX "promotions"."referrals_month_cost_idx";
CREATE OR REPLACE FUNCTION "promotions"."guard_referral_transition"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF ((OLD."status" = 'PENDING' AND NEW."status" IN ('HELD', 'QUALIFIED', 'REJECTED', 'EXPIRED')
       AND (NEW."held_at" IS NULL OR NEW."status" = 'HELD'))
      OR (OLD."status" = 'HELD' AND NEW."status" IN ('QUALIFIED', 'REJECTED')
       AND NEW."held_at" = OLD."held_at"
       AND NEW."hold_reasons" = OLD."hold_reasons"
       AND NEW."qualifying_order_id" = OLD."qualifying_order_id"
       AND NEW."qualifying_seller_order_id" = OLD."qualifying_seller_order_id"))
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
  DROP CONSTRAINT "referrals_cost_check",
  DROP CONSTRAINT "referrals_check_reasons_check",
  DROP CONSTRAINT "referrals_release_request_check",
  DROP CONSTRAINT "referrals_decided_by_check",
  DROP CONSTRAINT "referrals_hold_check",
  ADD CONSTRAINT "referrals_hold_check" CHECK (
    ("held_at" IS NOT NULL) = (cardinality("hold_reasons") > 0)
    AND ("status" <> 'HELD' OR "held_at" IS NOT NULL)
    AND ("status" NOT IN ('PENDING', 'EXPIRED') OR "held_at" IS NULL)
    AND array_position("hold_reasons", NULL) IS NULL
    AND "hold_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN']::TEXT[]),
  DROP CONSTRAINT "referrals_reject_reason_check",
  ADD CONSTRAINT "referrals_reject_reason_check" CHECK (
    ("status" = 'REJECTED') = ("reject_reason" IS NOT NULL)
    AND ("reject_reason" IS NULL OR "reject_reason" IN ('SAME_HOUSEHOLD', 'SAME_PAYMENT', 'CAP_REACHED', 'BUDGET_EXHAUSTED', 'OTHER_SOURCE'))),
  DROP CONSTRAINT "referrals_market_id_promotion_id_terms_id_fkey",
  DROP COLUMN "check_reasons",
  DROP COLUMN "checked_at",
  DROP COLUMN "release_requested_by_account_id",
  DROP COLUMN "release_requested_at",
  DROP COLUMN "terms_id",
  DROP COLUMN "decided_by_account_id",
  DROP COLUMN "cost_minor";
DROP TABLE "promotions"."referral_terms";
