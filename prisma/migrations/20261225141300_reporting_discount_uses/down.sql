-- Reverses 20261225141300_reporting_discount_uses. The rows are lost; they are derived data, read
-- again by their backfill once the migration is applied again (its progress row is removed here, so
-- it starts from the beginning).
SET lock_timeout = '5s';

DELETE FROM "reporting"."backfill_progress" WHERE "kind" = 'discount-uses';
ALTER TABLE "reporting"."backfill_progress" DROP CONSTRAINT "backfill_progress_kind_check";
ALTER TABLE "reporting"."backfill_progress"
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs',
      'net-revenue', 'referral-credits', 'admin-credits'));

DROP TABLE "reporting"."discount_uses";
