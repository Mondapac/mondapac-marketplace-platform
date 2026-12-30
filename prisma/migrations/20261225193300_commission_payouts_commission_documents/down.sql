-- Reverses 20261225193300_commission_payouts_commission_documents. Refused once a payout or a refund has a
-- task: its document was issued, and its number may never be given twice, or it is still owed and nothing
-- would write it again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."commission_invoice_tasks", "commission_payouts"."commission_return_tasks",
  "commission_payouts"."commission_documents" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."commission_invoice_tasks")
    OR EXISTS (SELECT 1 FROM "commission_payouts"."commission_return_tasks")
    OR EXISTS (SELECT 1 FROM "commission_payouts"."commission_documents") THEN
    RAISE EXCEPTION 'commission_payouts.commission_invoice_tasks: an invoice was issued or is owed; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "commission_payouts"."commission_document_lines";
DROP TABLE "commission_payouts"."commission_documents";
DROP TABLE "commission_payouts"."commission_document_sequences";
DROP TABLE "commission_payouts"."commission_return_tasks";
DROP TABLE "commission_payouts"."commission_invoice_tasks";
DROP FUNCTION "commission_payouts"."guard_commission_document_task"();
DROP FUNCTION "commission_payouts"."commission_document_line_matches_ledger"();
DROP FUNCTION "commission_payouts"."commission_document_matches_lines"();
DROP FUNCTION "commission_payouts"."guard_commission_document_number"();
DROP FUNCTION "commission_payouts"."commission_document_number_is_used"();
DROP FUNCTION "commission_payouts"."guard_commission_document_sequence"();
DROP FUNCTION "commission_payouts"."reject_commission_document_change"();

COMMIT;
