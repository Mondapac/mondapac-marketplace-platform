-- Tax section PR 3.3 (ADR-0073 decisions 7 and 11): the seller ledger and reporting's copy of it can
-- hold the tax on the platform's commission. `commission-tax` (debit) stands beside a `commission`
-- row, `refund-commission-tax` (credit) beside a `refund-commission` row, each with the tax rate and
-- the commission it applies to. NOTHING writes them yet: this only opens the CHECKs for the readers.
-- The checks that name the kinds change together in both schemas. Every row that passed the old
-- checks passes the new ones, so they are added NOT VALID here and validated by the next migration:
-- the lock is held only for the catalogue change. No new column, index or grant.
-- Prisma commits each ALTER by itself: keep it so (no BEGIN). One transaction over the three tables
-- would hold the seller ledger while it waits for reporting. After a lock time-out the file can run
-- again as it is.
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
    'commission-tax', 'refund-commission-tax')) NOT VALID,
  -- The kinds of the paid seller order have no source; every reversal, dispute or cashback row names
  -- the refund, dispute, promotions credit or clawback it comes from.
  ADD CONSTRAINT "ledger_entries_source_check" CHECK (
    ("kind" IN ('sale', 'shipping', 'commission', 'commission-tax') AND "source_id" IS NULL)
    OR ("kind" IN ('refund-sale', 'refund-shipping', 'refund-commission', 'dispute-debit', 'dispute-reinstate',
      'cashback-seller', 'refund-cashback-seller', 'refund-commission-tax')
      AND "source_id" IS NOT NULL)) NOT VALID,
  -- The list of kinds without a line is unchanged: both new kinds name the line of their commission.
  ADD CONSTRAINT "ledger_entries_line_check" CHECK (
    ("kind" IN ('shipping', 'refund-shipping', 'dispute-debit', 'dispute-reinstate', 'cashback-seller',
      'refund-cashback-seller'))
    = ("order_line_id" IS NULL)) NOT VALID,
  -- Zero only where a rounded share can be zero: a commission, the tax on it, and their reversals.
  ADD CONSTRAINT "ledger_entries_positive_credit_check" CHECK (
    "kind" IN ('commission', 'refund-commission', 'commission-tax', 'refund-commission-tax') OR "amount" > 0) NOT VALID,
  -- A commission row carries the commission rate (at most 30 %) and the goods it applies to; a tax row
  -- the tax rate, under tax's own limit (at most 50 %, as every other tax rate column), and the
  -- commission it applies to. Neither is ever above its base. No other kind carries a rate or a base.
  ADD CONSTRAINT "ledger_entries_commission_check" CHECK (
    ("kind" IN ('commission', 'refund-commission') AND "rate_bps" IS NOT NULL AND "base_amount" IS NOT NULL
      AND "rate_bps" BETWEEN 0 AND 3000 AND "base_amount" >= 0 AND "amount" <= "base_amount")
    OR ("kind" IN ('commission-tax', 'refund-commission-tax') AND "rate_bps" IS NOT NULL AND "base_amount" IS NOT NULL
      AND "rate_bps" BETWEEN 0 AND 5000 AND "base_amount" >= 0 AND "amount" <= "base_amount")
    OR ("kind" NOT IN ('commission', 'refund-commission', 'commission-tax', 'refund-commission-tax')
      AND "rate_bps" IS NULL AND "base_amount" IS NULL)) NOT VALID;

ALTER TABLE "reporting"."ledger_entries"
  DROP CONSTRAINT "ledger_entries_kind_check",
  DROP CONSTRAINT "ledger_entries_base_check",
  ADD CONSTRAINT "ledger_entries_kind_check" CHECK (
    "kind" IN ('commission', 'refund-commission', 'cashback-seller', 'refund-cashback-seller',
      'commission-tax', 'refund-commission-tax')) NOT VALID,
  ADD CONSTRAINT "ledger_entries_base_check" CHECK (
    ("kind" IN ('commission', 'refund-commission', 'commission-tax', 'refund-commission-tax')
      AND "base_amount" IS NOT NULL AND "amount" <= "base_amount")
    OR ("kind" IN ('cashback-seller', 'refund-cashback-seller') AND "base_amount" IS NULL)) NOT VALID;

ALTER TABLE "reporting"."daily_ledger"
  DROP CONSTRAINT "daily_ledger_kind_check",
  DROP CONSTRAINT "daily_ledger_amounts_check",
  ADD CONSTRAINT "daily_ledger_kind_check" CHECK (
    "kind" IN ('commission', 'refund-commission', 'cashback-seller', 'refund-cashback-seller',
      'commission-tax', 'refund-commission-tax')) NOT VALID,
  ADD CONSTRAINT "daily_ledger_amounts_check" CHECK (
    "amount" >= 0 AND "base_amount" >= 0
    AND ("kind" IN ('commission', 'refund-commission', 'commission-tax', 'refund-commission-tax') OR "base_amount" = 0)) NOT VALID;
