-- Marketing plan PR 3.6, part 3: whether a shop referral's rewards were given or taken back. Additive:
-- the version before writes none of the columns, so what it closes stays at NONE and the hourly check of
-- this version closes those rewards too. It cannot close one that is GIVEN: the CHECK refuses that. Turn `marketing.sellerReferral` on only once every API and
-- worker runs this version.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "marketing"."seller_referrals" ADD COLUMN "early_rate_at" TIMESTAMPTZ(6),
ADD COLUMN "giving_since" TIMESTAMPTZ(6),
ADD COLUMN "reward_state" TEXT NOT NULL DEFAULT 'NONE';

-- Hand-written: only a reached one is given its rewards, only a closed one loses them. No rule says
-- that a closed one must be CANCELLING, because the version before does not know the column.
ALTER TABLE "marketing"."seller_referrals"
  ADD CONSTRAINT "seller_referrals_reward_state_check" CHECK (
    "reward_state" = 'NONE'
    OR ("reward_state" = 'GIVEN' AND "status" = 'REACHED')
    OR ("reward_state" IN ('CANCELLING', 'CANCELLED') AND "status" = 'REJECTED')),
  -- A reward is being given: nothing but the end of that, or a close, may come next.
  ADD CONSTRAINT "seller_referrals_giving_check" CHECK (
    "giving_since" IS NULL OR ("reward_state" = 'NONE' AND "status" IN ('RUNNING', 'REACHED', 'REJECTED'))),
  ADD CONSTRAINT "seller_referrals_early_rate_check" CHECK ("early_rate_at" IS NULL OR "approved_at" IS NOT NULL);

-- Hand-written: what the hourly check has work with, by id: undecided, or a reward to give or to take
-- back. The table is new and small, so it is not built concurrently.
DROP INDEX "marketing"."seller_referrals_open_idx";
CREATE INDEX "seller_referrals_open_idx"
  ON "marketing"."seller_referrals" ("market_id", "id")
  WHERE "status" IN ('JOINED', 'RUNNING', 'HELD')
    OR ("status" = 'REACHED' AND "reward_state" = 'NONE')
    OR ("status" = 'REJECTED' AND "reward_state" IN ('NONE', 'CANCELLING'));

GRANT UPDATE ("reward_state", "early_rate_at", "giving_since") ON TABLE "marketing"."seller_referrals" TO "mondapac_app";
