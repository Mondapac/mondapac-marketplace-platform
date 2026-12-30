-- Money the platform owes a seller is paid with the seller's next payout (docs/design/domain/
-- commission-payouts.md 4.22). `netted_minor` may be below zero: the payout then gives that much back
-- on top of its seller orders, or without any (`gross_minor` 0). Every sum over `netted_minor`, the
-- journal's triggers and guards, and `transfer = gross - netted` stay as they are; only the checks
-- that kept the amount at zero or above are replaced.
--
-- One transaction, short locks. Every stored row passes the wider checks, so they are added NOT VALID
-- and the next migration (20261225194110) validates them.
--
-- RELEASE: every API and worker node first runs the version of this migration, then the panels.
-- No payout run may be due until every API and worker node is new: an older node takes what a payout
-- gave back for a debt of the seller and keeps it back again (domain doc 4.22).
-- The same after a rollback of the application: once a payout gave money back, no run until the nodes
-- are new again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "commission_payouts"."payouts"
  DROP CONSTRAINT "payouts_amounts_check",
  DROP CONSTRAINT "payouts_split_check",
  -- E - N = T. Without seller orders the payout must give something back.
  ADD CONSTRAINT "payouts_amounts_check" CHECK (
    "gross_minor" >= 0 AND "transfer_minor" >= 0
    AND ("gross_minor" >= 1 OR "netted_minor" < 0)
    AND "transfer_minor" = "gross_minor" - "netted_minor") NOT VALID,
  -- As before, but a later part may give back too: what is given back is cut at the limit.
  ADD CONSTRAINT "payouts_split_check" CHECK (
    num_nonnulls("split_id", "part_no", "part_count", "split_total_minor", "limit_minor") IN (0, 5)
    AND ("split_id" IS NOT NULL OR ("state" <> 'queued' AND "above_limit_reason" IS NULL))
    AND ("split_id" IS NULL OR (
      "approval_mode" = 'MANUAL'
      AND "part_no" BETWEEN 1 AND "part_count"
      AND "limit_minor" >= 1 AND "split_total_minor" > "limit_minor" AND "transfer_minor" >= 1
      AND ("part_no" = 1 OR "netted_minor" <= 0)
      AND ("state" <> 'queued' OR "part_no" > 1)
      AND ("state" <> 'awaiting-approval' OR "part_no" = 1)))) NOT VALID;

ALTER TABLE "commission_payouts"."payout_postings"
  DROP CONSTRAINT "payout_postings_accounts_check",
  -- As before; a payout that gives back is a debit of what the seller owes (receivable above zero),
  -- and one without seller orders leaves the payable account alone.
  ADD CONSTRAINT "payout_postings_accounts_check" CHECK (
    CASE "kind"
      WHEN 'payout-instructed' THEN
        "payable_minor" >= 0 AND "in_transit_minor" < 0 AND "cash_minor" = 0
        AND ("payable_minor" > 0 OR "receivable_minor" > 0)
      WHEN 'payout-netting' THEN
        "payable_minor" > 0 AND "in_transit_minor" = 0 AND "receivable_minor" < 0 AND "cash_minor" = 0
      WHEN 'payout-unwound' THEN
        "payable_minor" <= 0 AND "in_transit_minor" > 0 AND "cash_minor" = 0
        AND ("payable_minor" < 0 OR "receivable_minor" < 0)
      WHEN 'transfer-settled' THEN
        "payable_minor" = 0 AND "in_transit_minor" > 0 AND "receivable_minor" = 0 AND "cash_minor" < 0
      WHEN 'transfer-after-abandon' THEN
        "payable_minor" = 0 AND "in_transit_minor" = 0 AND "receivable_minor" > 0 AND "cash_minor" < 0
      WHEN 'late-transfer-returned' THEN
        "payable_minor" = 0 AND "in_transit_minor" = 0 AND "receivable_minor" < 0 AND "cash_minor" > 0
      ELSE false
    END) NOT VALID;
