-- A friend referral whose abuse check is not clear waits for a person (marketing 3.2, R16): the
-- status HELD, when and why. Until now such a referral stayed PENDING and expired without a word.
-- Additive: the version before this one never writes HELD, and leaves a HELD row alone.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "promotions"."referrals"
  ADD COLUMN "held_at" TIMESTAMPTZ(6),
  ADD COLUMN "hold_reasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  DROP CONSTRAINT "referrals_status_check",
  ADD CONSTRAINT "referrals_status_check" CHECK ("status" IN ('PENDING', 'HELD', 'QUALIFIED', 'REJECTED', 'EXPIRED')),
  DROP CONSTRAINT "referrals_decision_check",
  -- The seller order: the one that qualified the referral, or the one it was held at.
  ADD CONSTRAINT "referrals_decision_check" CHECK (
    ("status" IN ('PENDING', 'HELD')) = ("decided_at" IS NULL)
    AND ("status" IN ('HELD', 'QUALIFIED') OR "held_at" IS NOT NULL) = ("qualifying_seller_order_id" IS NOT NULL)
    AND ("qualifying_seller_order_id" IS NULL) = ("qualifying_order_id" IS NULL)),
  ADD CONSTRAINT "referrals_hold_check" CHECK (
    ("held_at" IS NOT NULL) = (cardinality("hold_reasons") > 0)
    AND ("status" <> 'HELD' OR "held_at" IS NOT NULL)
    AND ("status" NOT IN ('PENDING', 'EXPIRED') OR "held_at" IS NULL)
    AND array_position("hold_reasons", NULL) IS NULL
    AND "hold_reasons" <@ ARRAY['SAME_ADDRESS', 'SAME_PHONE', 'ADDRESS_UNKNOWN', 'PHONE_UNKNOWN', 'CARD_UNKNOWN']::TEXT[]);

-- The referrals waiting for a person, oldest first.
CREATE INDEX "referrals_held_idx" ON "promotions"."referrals" ("market_id", "held_at", "id") WHERE "status" = 'HELD';

-- PENDING is decided or held once; HELD is qualified or rejected once, and what it was held for and
-- at which order never changes.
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

GRANT UPDATE ("held_at", "hold_reasons") ON TABLE "promotions"."referrals" TO "mondapac_app";
