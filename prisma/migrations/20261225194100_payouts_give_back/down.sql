-- Reverses 20261225194100_payouts_give_back. It refuses to run once a payout that gives money back is
-- stored: the old checks cannot hold it, and without it the seller would be paid a second time.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

LOCK TABLE "commission_payouts"."payouts", "commission_payouts"."payout_postings" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."payouts" WHERE "netted_minor" < 0) THEN
    RAISE EXCEPTION 'a payout that gives money back is stored: this migration cannot be reversed';
  END IF;
END; $$;

ALTER TABLE "commission_payouts"."payouts"
  DROP CONSTRAINT "payouts_amounts_check",
  DROP CONSTRAINT "payouts_split_check",
  ADD CONSTRAINT "payouts_amounts_check" CHECK (
    "gross_minor" >= 1 AND "netted_minor" >= 0 AND "transfer_minor" >= 0
    AND "transfer_minor" = "gross_minor" - "netted_minor"),
  ADD CONSTRAINT "payouts_split_check" CHECK (
    num_nonnulls("split_id", "part_no", "part_count", "split_total_minor", "limit_minor") IN (0, 5)
    AND ("split_id" IS NOT NULL OR ("state" <> 'queued' AND "above_limit_reason" IS NULL))
    AND ("split_id" IS NULL OR (
      "approval_mode" = 'MANUAL'
      AND "part_no" BETWEEN 1 AND "part_count"
      AND "limit_minor" >= 1 AND "split_total_minor" > "limit_minor" AND "transfer_minor" >= 1
      AND ("part_no" = 1 OR "netted_minor" = 0)
      AND ("state" <> 'queued' OR "part_no" > 1)
      AND ("state" <> 'awaiting-approval' OR "part_no" = 1))));

ALTER TABLE "commission_payouts"."payout_postings"
  DROP CONSTRAINT "payout_postings_accounts_check",
  ADD CONSTRAINT "payout_postings_accounts_check" CHECK (
    CASE "kind"
      WHEN 'payout-instructed' THEN
        "payable_minor" > 0 AND "in_transit_minor" < 0 AND "receivable_minor" <= 0 AND "cash_minor" = 0
      WHEN 'payout-netting' THEN
        "payable_minor" > 0 AND "in_transit_minor" = 0 AND "receivable_minor" < 0 AND "cash_minor" = 0
      WHEN 'payout-unwound' THEN
        "payable_minor" < 0 AND "in_transit_minor" > 0 AND "receivable_minor" >= 0 AND "cash_minor" = 0
      WHEN 'transfer-settled' THEN
        "payable_minor" = 0 AND "in_transit_minor" > 0 AND "receivable_minor" = 0 AND "cash_minor" < 0
      WHEN 'transfer-after-abandon' THEN
        "payable_minor" = 0 AND "in_transit_minor" = 0 AND "receivable_minor" > 0 AND "cash_minor" < 0
      WHEN 'late-transfer-returned' THEN
        "payable_minor" = 0 AND "in_transit_minor" = 0 AND "receivable_minor" < 0 AND "cash_minor" > 0
      ELSE false
    END);
COMMIT;
