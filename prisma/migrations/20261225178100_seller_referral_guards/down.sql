-- Reverses 20261225178100_seller_referral_guards. The version before it counts a sale Mondapac refunded
-- as sold, and lets a comparison settle what an admin must: the down refuses while a referral that is
-- not over depends on either; an admin settles or closes those first. The refunds themselves stay in
-- ordering, but nothing fills the table again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "marketing"."seller_referrals", "commission_payouts"."platform_borne_refunds" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "marketing"."seller_referrals"
             WHERE "status" IN ('RUNNING', 'HELD', 'REACHED') AND cardinality("identity_holds") > 0) THEN
    RAISE EXCEPTION 'marketing.seller_referrals: a referral waits for an admin';
  END IF;
  IF EXISTS (SELECT 1 FROM "marketing"."seller_referrals" r
             JOIN "commission_payouts"."platform_borne_refunds" p
               ON p."market_id" = r."market_id" AND p."seller_id" = r."seller_id"
             WHERE r."status" IN ('RUNNING', 'HELD', 'REACHED')) THEN
    RAISE EXCEPTION 'commission_payouts.platform_borne_refunds: a referral still counts them';
  END IF;
END $$;

DROP TABLE "commission_payouts"."platform_borne_refunds";

-- What is over keeps the nearest reason the older version knows.
ALTER TABLE "marketing"."seller_referrals"
  DROP CONSTRAINT "seller_referrals_identity_holds_check",
  DROP CONSTRAINT "seller_referrals_hold_reasons_check",
  DROP COLUMN "identity_holds";
UPDATE "marketing"."seller_referrals"
  SET "hold_reasons" = array_replace(array_replace(array_replace("hold_reasons",
    'BANK_ACCOUNT_CHANGED', 'BANK_ACCOUNT_UNKNOWN'), 'OWNER_MAYBE_SAME', 'BUSINESS_UNKNOWN'), 'OWNER_UNKNOWN', 'BUSINESS_UNKNOWN')
  WHERE "hold_reasons" && ARRAY['BANK_ACCOUNT_CHANGED', 'OWNER_MAYBE_SAME', 'OWNER_UNKNOWN']::TEXT[];
ALTER TABLE "marketing"."seller_referrals"
  ADD CONSTRAINT "seller_referrals_hold_reasons_check" CHECK (
    "hold_reasons" <@ ARRAY['BUSINESS_UNKNOWN', 'BANK_ACCOUNT_UNKNOWN', 'SHOP_NOT_SELLING', 'REFERRER_NOT_SELLING']::TEXT[]
    AND ("status" <> 'HELD' OR cardinality("hold_reasons") >= 1)
    AND ("goal_reached_at" IS NOT NULL OR cardinality("hold_reasons") = 0));
COMMIT;
