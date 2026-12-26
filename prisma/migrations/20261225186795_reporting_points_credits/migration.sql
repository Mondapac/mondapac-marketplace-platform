-- Net revenue takes off the store credit buyers take with points (FE-20261226-net-revenue-points-credit).
-- Hand-written: two CHECKs that the Prisma schema cannot declare get one more value each. An older
-- node reads both tables without looking at these values (it sums the credits, and asks for the kinds
-- it knows), so it is safe beside the new worker, the only writer of them.
--
-- One statement swaps the list, so neither column is ever without one and a try that stopped half way
-- (lock_timeout) can simply run again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "reporting"."platform_credits"
  DROP CONSTRAINT "platform_credits_kind_check",
  ADD CONSTRAINT "platform_credits_kind_check" CHECK (
    ("source" = 'promotions' AND "kind" IN ('referrer-reward', 'referee-reward'))
    OR ("source" = 'wallet' AND "kind" = 'admin-credit')
    OR ("source" = 'wallet-points' AND "kind" = 'points-reward')) NOT VALID;
ALTER TABLE "reporting"."platform_credits" VALIDATE CONSTRAINT "platform_credits_kind_check";

ALTER TABLE "reporting"."backfill_progress"
  DROP CONSTRAINT "backfill_progress_kind_check",
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs',
      'net-revenue', 'referral-credits', 'admin-credits', 'discount-uses', 'points-credits')) NOT VALID;
ALTER TABLE "reporting"."backfill_progress" VALIDATE CONSTRAINT "backfill_progress_kind_check";
