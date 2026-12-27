-- Reverses the kinds of a seller's extra points: the checks as 20261225185990 wrote them. A row of these
-- kinds would break them, so the down refuses while one exists.
-- One transaction under a lock, so no row slips in between the check and the drop.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."ledger_entries" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."ledger_entries"
             WHERE "kind" IN ('seller-points', 'seller-points-tax', 'refund-seller-points', 'refund-seller-points-tax')) THEN
    RAISE EXCEPTION 'commission_payouts.ledger_entries holds charges for extra points: cannot go down';
  END IF;
END $$;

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
    'commission-tax', 'refund-commission-tax')),
  ADD CONSTRAINT "ledger_entries_source_check" CHECK (
    ("kind" IN ('sale', 'shipping', 'commission', 'commission-tax') AND "source_id" IS NULL)
    OR ("kind" IN ('refund-sale', 'refund-shipping', 'refund-commission', 'dispute-debit', 'dispute-reinstate',
      'cashback-seller', 'refund-cashback-seller', 'refund-commission-tax')
      AND "source_id" IS NOT NULL)),
  ADD CONSTRAINT "ledger_entries_line_check" CHECK (
    ("kind" IN ('shipping', 'refund-shipping', 'dispute-debit', 'dispute-reinstate', 'cashback-seller',
      'refund-cashback-seller'))
    = ("order_line_id" IS NULL)),
  ADD CONSTRAINT "ledger_entries_positive_credit_check" CHECK (
    "kind" IN ('commission', 'refund-commission', 'commission-tax', 'refund-commission-tax') OR "amount" > 0),
  ADD CONSTRAINT "ledger_entries_commission_check" CHECK (
    ("kind" IN ('commission', 'refund-commission') AND "rate_bps" IS NOT NULL AND "base_amount" IS NOT NULL
      AND "rate_bps" BETWEEN 0 AND 3000 AND "base_amount" >= 0 AND "amount" <= "base_amount")
    OR ("kind" IN ('commission-tax', 'refund-commission-tax') AND "rate_bps" IS NOT NULL AND "base_amount" IS NOT NULL
      AND "rate_bps" BETWEEN 0 AND 5000 AND "base_amount" >= 0 AND "amount" <= "base_amount")
    OR ("kind" NOT IN ('commission', 'refund-commission', 'commission-tax', 'refund-commission-tax')
      AND "rate_bps" IS NULL AND "base_amount" IS NULL));

COMMIT;
