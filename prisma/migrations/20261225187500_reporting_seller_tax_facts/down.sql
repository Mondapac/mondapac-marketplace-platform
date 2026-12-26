-- Reverses 20261225187500_reporting_seller_tax_facts. Roll the code back first: every sales write
-- names this table. The rows are derived data: the two backfill passes read them again from ordering
-- once the migration is applied again (their progress rows are removed here). Only the zone a day was
-- first counted in is lost: it is then the seller's zone at that time.
SET lock_timeout = '5s';

DELETE FROM "reporting"."backfill_progress" WHERE "kind" IN ('tax-sales', 'tax-refunds');
ALTER TABLE "reporting"."backfill_progress"
  DROP CONSTRAINT "backfill_progress_kind_check",
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs',
      'net-revenue', 'referral-credits', 'admin-credits', 'discount-uses', 'points-credits')) NOT VALID;
ALTER TABLE "reporting"."backfill_progress" VALIDATE CONSTRAINT "backfill_progress_kind_check";

DROP TABLE "reporting"."seller_tax_facts";
