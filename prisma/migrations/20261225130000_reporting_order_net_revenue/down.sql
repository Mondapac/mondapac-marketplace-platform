-- Reverses 20261225130000_reporting_order_net_revenue. The net revenue per order and the credits are
-- lost; they are derived data, read again by their backfills once the migration is applied again
-- (their progress rows are removed here, so they start from the beginning).
SET lock_timeout = '5s';

DELETE FROM "reporting"."backfill_progress"
  WHERE "kind" IN ('net-revenue', 'referral-credits', 'admin-credits');
ALTER TABLE "reporting"."backfill_progress" DROP CONSTRAINT "backfill_progress_kind_check";
ALTER TABLE "reporting"."backfill_progress"
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs'));

DROP TABLE "reporting"."platform_credits";
DROP TABLE "reporting"."order_net_revenue";
