-- Reverses 20261225050500_reporting_delivery_costs. The delivery costs are lost; they are derived
-- data, read again by their backfill once the migration is applied again (its progress row is
-- removed here, so it starts from the beginning). Regions older than a day come from
-- `reporting.seller_orders`, which keeps them.
SET lock_timeout = '5s';

DELETE FROM "reporting"."backfill_progress" WHERE "kind" = 'delivery-costs';
ALTER TABLE "reporting"."backfill_progress" DROP CONSTRAINT "backfill_progress_kind_check";
ALTER TABLE "reporting"."backfill_progress"
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first'));

DROP TABLE "reporting"."delivery_costs";
