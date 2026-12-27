-- Marketing plan PR 6.8 (ADR-0081): the seller ledger can hold what a seller pays for the extra points it
-- gives. `seller-points` and `seller-points-tax` are debits, `refund-seller-points` and
-- `refund-seller-points-tax` credits. Nothing writes them while the points of shops are off.
-- Every row that passed the old checks passes the new ones, so they are added NOT VALID here and
-- validated by the next migration: the lock is held only for the catalogue change. No new column, index
-- or grant. Reporting keeps no copy of these kinds.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "commission_payouts"."ledger_entries"
  DROP CONSTRAINT "ledger_entries_kind_check",
  DROP CONSTRAINT "ledger_entries_source_check",
  DROP CONSTRAINT "ledger_entries_line_check",
  DROP CONSTRAINT "ledger_entries_positive_credit_check",
  DROP CONSTRAINT "ledger_entries_commission_check",
  ADD CONSTRAINT "ledger_entries_kind_check" CHECK ("kind" IN (
    'sale', 'shipping', 'commission',
    'refund-sale', 'refund-shipping', 'refund-commission',
    'dispute-debit', 'dispute-reinstate',
    'cashback-seller', 'refund-cashback-seller',
    'commission-tax', 'refund-commission-tax',
    'seller-points', 'seller-points-tax', 'refund-seller-points', 'refund-seller-points-tax')) NOT VALID,
  -- Every points row names the charge of the points program it comes from.
  ADD CONSTRAINT "ledger_entries_source_check" CHECK (
    ("kind" IN ('sale', 'shipping', 'commission', 'commission-tax') AND "source_id" IS NULL)
    OR ("kind" IN ('refund-sale', 'refund-shipping', 'refund-commission', 'dispute-debit', 'dispute-reinstate',
      'cashback-seller', 'refund-cashback-seller', 'refund-commission-tax',
      'seller-points', 'seller-points-tax', 'refund-seller-points', 'refund-seller-points-tax')
      AND "source_id" IS NOT NULL)) NOT VALID,
  -- A shop pays for the points of a whole seller order: no line.
  ADD CONSTRAINT "ledger_entries_line_check" CHECK (
    ("kind" IN ('shipping', 'refund-shipping', 'dispute-debit', 'dispute-reinstate', 'cashback-seller',
      'refund-cashback-seller', 'seller-points', 'seller-points-tax', 'refund-seller-points', 'refund-seller-points-tax'))
    = ("order_line_id" IS NULL)) NOT VALID,
  -- As before: a points row is never zero.
  ADD CONSTRAINT "ledger_entries_positive_credit_check" CHECK (
    "kind" IN ('commission', 'refund-commission', 'commission-tax', 'refund-commission-tax') OR "amount" > 0) NOT VALID,
  -- As before; a points tax row carries the tax rate and the charge it applies to, as the tax on the
  -- commission does.
  ADD CONSTRAINT "ledger_entries_commission_check" CHECK (
    ("kind" IN ('commission', 'refund-commission') AND "rate_bps" IS NOT NULL AND "base_amount" IS NOT NULL
      AND "rate_bps" BETWEEN 0 AND 3000 AND "base_amount" >= 0 AND "amount" <= "base_amount")
    OR ("kind" IN ('commission-tax', 'refund-commission-tax', 'seller-points-tax', 'refund-seller-points-tax')
      AND "rate_bps" IS NOT NULL AND "base_amount" IS NOT NULL
      AND "rate_bps" BETWEEN 0 AND 5000 AND "base_amount" >= 0 AND "amount" <= "base_amount")
    OR ("kind" NOT IN ('commission', 'refund-commission', 'commission-tax', 'refund-commission-tax',
      'seller-points-tax', 'refund-seller-points-tax')
      AND "rate_bps" IS NULL AND "base_amount" IS NULL)) NOT VALID;
