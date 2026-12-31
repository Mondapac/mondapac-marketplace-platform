-- Before live card payments (docs/design/domain/commission-payouts.md 4.9a): Stripe's two appeal
-- statuses of a dispute, and the nightly money check `disputes`, which compares the money the bank
-- took and gave back with payments' disputes.
--
-- Three small tables, at most some hundred rows each, so the wider CHECKs are validated at once.
SET lock_timeout = '5s';

ALTER TABLE "commission_payouts"."dispute_cases"
  DROP CONSTRAINT "dispute_cases_status_check",
  ADD CONSTRAINT "dispute_cases_status_check" CHECK ("status" IN ('warning_needs_response',
    'warning_under_review', 'warning_closed', 'needs_response', 'under_review',
    'appeal_needs_response', 'appeal_under_review', 'won', 'lost', 'prevented'));

ALTER TABLE "commission_payouts"."money_check_differences"
  DROP CONSTRAINT "money_check_differences_check_name_check",
  DROP CONSTRAINT "money_check_differences_subject_type_check",
  DROP CONSTRAINT "money_check_differences_refs_check",
  ADD CONSTRAINT "money_check_differences_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees', 'disputes',
     'seller-ledger', 'store-credit', 'commission-rewards')),
  ADD CONSTRAINT "money_check_differences_subject_type_check" CHECK (
    CASE "check_name"
      WHEN 'seller-ledger' THEN
        "subject_type" = CASE "kind" WHEN 'order-paid' THEN 'seller-order' ELSE 'payout' END
      WHEN 'store-credit' THEN
        "subject_type" = CASE "kind" WHEN 'credit-journal' THEN 'wallet-journal' ELSE 'wallet-account' END
      WHEN 'commission-rewards' THEN "subject_type" = 'commission-reward'
      WHEN 'disputes' THEN "subject_type" IN ('dispute', 'stripe-object')
      ELSE "subject_type" IN ('order', 'refund', 'payout', 'fee', 'stripe-object')
    END),
  -- Ids only, as before; a dispute's id (dp_, du_) is new.
  ADD CONSTRAINT "money_check_differences_refs_check" CHECK (
    "subject_ref" ~ '^[A-Za-z0-9:_-]{1,204}$'
    AND ("provider_ref" IS NULL
      OR "provider_ref" ~ '^(ch|py|pi|re|pyr|tr|txn|dp|du)_[A-Za-z0-9_]{1,200}$'));

-- After the differences, as a night writes them.
ALTER TABLE "commission_payouts"."money_check_runs"
  DROP CONSTRAINT "money_check_runs_check_name_check",
  ADD CONSTRAINT "money_check_runs_check_name_check" CHECK ("check_name" IN
    ('seller-transfers', 'buyer-payments', 'refunds', 'stripe-fees', 'disputes',
     'seller-ledger', 'store-credit', 'commission-rewards'));
