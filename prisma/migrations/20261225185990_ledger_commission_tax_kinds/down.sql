-- Reverses the commission tax kinds: the checks as 20261117150001, 20261025190000 and 20261123120000
-- wrote them. A row of either kind would break them, so the down refuses while one exists.
-- One transaction under a lock, so no row slips in between the check and the drop.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."ledger_entries", "reporting"."ledger_entries",
  "reporting"."daily_ledger" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."ledger_entries"
             WHERE "kind" IN ('commission-tax', 'refund-commission-tax'))
     OR EXISTS (SELECT 1 FROM "reporting"."ledger_entries"
                WHERE "kind" IN ('commission-tax', 'refund-commission-tax'))
     OR EXISTS (SELECT 1 FROM "reporting"."daily_ledger"
                WHERE "kind" IN ('commission-tax', 'refund-commission-tax')) THEN
    RAISE EXCEPTION 'commission-tax or refund-commission-tax rows exist in commission_payouts.ledger_entries, reporting.ledger_entries or reporting.daily_ledger';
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
    'cashback-seller', 'refund-cashback-seller')),
  ADD CONSTRAINT "ledger_entries_source_check" CHECK (
    ("kind" IN ('sale', 'shipping', 'commission') AND "source_id" IS NULL)
    OR ("kind" IN ('refund-sale', 'refund-shipping', 'refund-commission', 'dispute-debit', 'dispute-reinstate',
      'cashback-seller', 'refund-cashback-seller')
      AND "source_id" IS NOT NULL)),
  ADD CONSTRAINT "ledger_entries_line_check" CHECK (
    ("kind" IN ('shipping', 'refund-shipping', 'dispute-debit', 'dispute-reinstate', 'cashback-seller',
      'refund-cashback-seller'))
    = ("order_line_id" IS NULL)),
  ADD CONSTRAINT "ledger_entries_positive_credit_check" CHECK (
    "kind" IN ('commission', 'refund-commission') OR "amount" > 0),
  ADD CONSTRAINT "ledger_entries_commission_check" CHECK (
    ("kind" IN ('commission', 'refund-commission') AND "rate_bps" IS NOT NULL AND "base_amount" IS NOT NULL
      AND "rate_bps" BETWEEN 0 AND 3000 AND "base_amount" >= 0 AND "amount" <= "base_amount")
    OR ("kind" NOT IN ('commission', 'refund-commission') AND "rate_bps" IS NULL AND "base_amount" IS NULL));

ALTER TABLE "reporting"."ledger_entries"
  DROP CONSTRAINT "ledger_entries_kind_check",
  DROP CONSTRAINT "ledger_entries_base_check",
  ADD CONSTRAINT "ledger_entries_kind_check" CHECK (
    "kind" IN ('commission', 'refund-commission', 'cashback-seller', 'refund-cashback-seller')),
  ADD CONSTRAINT "ledger_entries_base_check" CHECK (
    ("kind" IN ('commission', 'refund-commission')
      AND "base_amount" IS NOT NULL AND "amount" <= "base_amount")
    OR ("kind" IN ('cashback-seller', 'refund-cashback-seller') AND "base_amount" IS NULL));

ALTER TABLE "reporting"."daily_ledger"
  DROP CONSTRAINT "daily_ledger_kind_check",
  DROP CONSTRAINT "daily_ledger_amounts_check",
  ADD CONSTRAINT "daily_ledger_kind_check" CHECK (
    "kind" IN ('commission', 'refund-commission', 'cashback-seller', 'refund-cashback-seller')),
  ADD CONSTRAINT "daily_ledger_amounts_check" CHECK (
    "amount" >= 0 AND "base_amount" >= 0
    AND ("kind" IN ('commission', 'refund-commission') OR "base_amount" = 0));

COMMIT;
