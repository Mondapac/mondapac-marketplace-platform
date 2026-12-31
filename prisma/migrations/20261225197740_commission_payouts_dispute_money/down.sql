-- Reverses 20261225197740_commission_payouts_dispute_money. It refuses to run while a dispute is in an
-- appeal, or once the check `disputes` found a difference (none is ever removed). The runs of that
-- check stay as well, so the older CHECK on their name comes back NOT VALID: it holds for new rows.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE "commission_payouts"."dispute_cases", "commission_payouts"."money_check_differences"
  IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."dispute_cases"
             WHERE "status" IN ('appeal_needs_response', 'appeal_under_review')) THEN
    RAISE EXCEPTION 'a dispute is in an appeal: this migration cannot be reversed now';
  END IF;
  IF EXISTS (SELECT 1 FROM "commission_payouts"."money_check_differences"
             WHERE "check_name" = 'disputes') THEN
    RAISE EXCEPTION 'the money check found a difference in a dispute: this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "commission_payouts"."money_check_runs"
  DROP CONSTRAINT "money_check_runs_check_name_check",
  ADD CONSTRAINT "money_check_runs_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees',
     'seller-ledger', 'store-credit', 'commission-rewards')) NOT VALID;

ALTER TABLE "commission_payouts"."money_check_differences"
  DROP CONSTRAINT "money_check_differences_check_name_check",
  DROP CONSTRAINT "money_check_differences_subject_type_check",
  DROP CONSTRAINT "money_check_differences_refs_check",
  ADD CONSTRAINT "money_check_differences_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees',
     'seller-ledger', 'store-credit', 'commission-rewards')),
  ADD CONSTRAINT "money_check_differences_subject_type_check" CHECK (
    CASE "check_name"
      WHEN 'seller-ledger' THEN
        "subject_type" = CASE "kind" WHEN 'order-paid' THEN 'seller-order' ELSE 'payout' END
      WHEN 'store-credit' THEN
        "subject_type" = CASE "kind" WHEN 'credit-journal' THEN 'wallet-journal' ELSE 'wallet-account' END
      WHEN 'commission-rewards' THEN "subject_type" = 'commission-reward'
      ELSE "subject_type" IN ('order', 'refund', 'payout', 'fee', 'stripe-object')
    END),
  ADD CONSTRAINT "money_check_differences_refs_check" CHECK (
    "subject_ref" ~ '^[A-Za-z0-9:_-]{1,204}$'
    AND ("provider_ref" IS NULL OR "provider_ref" ~ '^(ch|py|pi|re|pyr|tr|txn)_[A-Za-z0-9_]{1,200}$'));

ALTER TABLE "commission_payouts"."dispute_cases"
  DROP CONSTRAINT "dispute_cases_status_check",
  ADD CONSTRAINT "dispute_cases_status_check" CHECK ("status" IN ('warning_needs_response',
    'warning_under_review', 'warning_closed', 'needs_response', 'under_review', 'won', 'lost',
    'prevented'));
COMMIT;
