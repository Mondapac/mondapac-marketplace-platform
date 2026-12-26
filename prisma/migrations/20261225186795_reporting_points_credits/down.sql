-- Reverses 20261225186795_reporting_points_credits. Roll the code back first, with `loyalty.enabled` off. The rows are derived
-- data: the backfill reads them from the wallet again once the migration is applied again (its
-- progress row is removed here, so it starts from the beginning).
SET lock_timeout = '5s';

DELETE FROM "reporting"."platform_credits" WHERE "source" = 'wallet-points';
DELETE FROM "reporting"."backfill_progress" WHERE "kind" = 'points-credits';
ALTER TABLE "reporting"."platform_credits"
  DROP CONSTRAINT "platform_credits_kind_check",
  ADD CONSTRAINT "platform_credits_kind_check" CHECK (
    ("source" = 'promotions' AND "kind" IN ('referrer-reward', 'referee-reward'))
    OR ("source" = 'wallet' AND "kind" = 'admin-credit')) NOT VALID;
ALTER TABLE "reporting"."platform_credits" VALIDATE CONSTRAINT "platform_credits_kind_check";

ALTER TABLE "reporting"."backfill_progress"
  DROP CONSTRAINT "backfill_progress_kind_check",
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs',
      'net-revenue', 'referral-credits', 'admin-credits', 'discount-uses')) NOT VALID;
ALTER TABLE "reporting"."backfill_progress" VALIDATE CONSTRAINT "backfill_progress_kind_check";
