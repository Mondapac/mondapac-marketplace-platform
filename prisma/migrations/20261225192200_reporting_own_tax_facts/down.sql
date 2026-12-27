-- Reverses 20261225192200_reporting_own_tax_facts. Roll the code back first: the sales, invoice and
-- net revenue writes name these columns and this table. Everything here is derived data: the three
-- backfill passes read it again once the migration is applied again (their progress rows go here).
SET lock_timeout = '5s';

BEGIN;

DELETE FROM "reporting"."backfill_progress"
 WHERE "kind" IN ('own-tax-sales', 'fee-charges', 'invoice-tax');
ALTER TABLE "reporting"."backfill_progress"
  DROP CONSTRAINT "backfill_progress_kind_check",
  ADD CONSTRAINT "backfill_progress_kind_check" CHECK (
    "kind" IN ('seller-orders', 'refunds', 'ledger', 'delivery', 'buyer-first', 'delivery-costs',
      'net-revenue', 'referral-credits', 'admin-credits', 'discount-uses', 'points-credits',
      'tax-sales', 'tax-refunds')) NOT VALID;
ALTER TABLE "reporting"."backfill_progress" VALIDATE CONSTRAINT "backfill_progress_kind_check";

DROP TABLE "reporting"."fee_charges";
ALTER TABLE "reporting"."order_net_revenue" DROP COLUMN "fees_complete";

ALTER TABLE "reporting"."courier_invoices" DROP CONSTRAINT "courier_invoices_billed_check";
ALTER TABLE "reporting"."courier_invoices"
  DROP COLUMN "billed_tax_amount",
  DROP COLUMN "billed_amount";

ALTER TABLE "reporting"."seller_orders"
  DROP CONSTRAINT "seller_orders_platform_status_check",
  DROP CONSTRAINT "seller_orders_own_tax_check";
ALTER TABLE "reporting"."seller_orders"
  DROP COLUMN "platform_status",
  DROP COLUMN "shipping_tax_recorded";

COMMIT;
