-- Reverses 20261225178200_seller_referral_rewards. The version before it can close a referral but not
-- take its rewards back, so the down refuses while one was given and is not taken back: an admin
-- closes it first, or the rewards end by themselves and the row is settled by hand.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "marketing"."seller_referrals" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "marketing"."seller_referrals"
             WHERE "reward_state" IN ('GIVEN', 'CANCELLING') OR "giving_since" IS NOT NULL
                OR ("early_rate_at" IS NOT NULL AND "reward_state" <> 'CANCELLED')) THEN
    RAISE EXCEPTION 'marketing.seller_referrals: a referral has rewards that were not taken back';
  END IF;
END $$;

DROP INDEX "marketing"."seller_referrals_open_idx";
CREATE INDEX "seller_referrals_open_idx"
  ON "marketing"."seller_referrals" ("market_id", "id") WHERE "status" IN ('JOINED', 'RUNNING', 'HELD');
ALTER TABLE "marketing"."seller_referrals"
  DROP CONSTRAINT "seller_referrals_early_rate_check",
  DROP CONSTRAINT "seller_referrals_giving_check",
  DROP CONSTRAINT "seller_referrals_reward_state_check",
  DROP COLUMN "early_rate_at",
  DROP COLUMN "giving_since",
  DROP COLUMN "reward_state";
COMMIT;
