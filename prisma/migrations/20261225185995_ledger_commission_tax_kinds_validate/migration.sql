-- Validates the CHECKs the migration before this one added as NOT VALID: every row holds an old kind
-- and passes. In its own transaction, so reads and writes go on while the rows are read.
SET lock_timeout = '5s';
SET statement_timeout = '10min';

ALTER TABLE "commission_payouts"."ledger_entries"
  VALIDATE CONSTRAINT "ledger_entries_kind_check",
  VALIDATE CONSTRAINT "ledger_entries_source_check",
  VALIDATE CONSTRAINT "ledger_entries_line_check",
  VALIDATE CONSTRAINT "ledger_entries_positive_credit_check",
  VALIDATE CONSTRAINT "ledger_entries_commission_check";

ALTER TABLE "reporting"."ledger_entries"
  VALIDATE CONSTRAINT "ledger_entries_kind_check",
  VALIDATE CONSTRAINT "ledger_entries_base_check";

ALTER TABLE "reporting"."daily_ledger"
  VALIDATE CONSTRAINT "daily_ledger_kind_check",
  VALIDATE CONSTRAINT "daily_ledger_amounts_check";
