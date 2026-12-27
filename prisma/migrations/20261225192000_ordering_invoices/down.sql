-- Reverses 20261225192000_ordering_invoices. Refused once an invoice was issued: the buyer has it, and
-- its number may never be given twice. Until then only the tasks of paid seller orders are lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "ordering"."invoices" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ordering"."invoices") THEN
    RAISE EXCEPTION 'ordering.invoices: an invoice was issued; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "ordering"."invoice_lines";
DROP TABLE "ordering"."invoices";
DROP TABLE "ordering"."invoice_sequences";
DROP TABLE "ordering"."invoice_tasks";
DROP FUNCTION "ordering"."reject_invoice_change"();
DROP FUNCTION "ordering"."guard_invoice_sequence"();
DROP FUNCTION "ordering"."invoice_number_is_used"();
DROP FUNCTION "ordering"."guard_invoice_number"();
DROP FUNCTION "ordering"."invoice_matches_lines"();
DROP FUNCTION "ordering"."guard_invoice_task"();

COMMIT;
