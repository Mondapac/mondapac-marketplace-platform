-- Reverses 20261225070000_shipping_courier_invoice_decisions. Never run this against production after
-- launch: who confirmed, voided and decided is lost, and a closed dispute is a disputed line again.
SET lock_timeout = '5s';

REVOKE UPDATE ("kind", "file_kind", "result", "decision", "decided_at", "decided_by", "counts") ON TABLE "shipping"."courier_invoice_lines" FROM "mondapac_app";
REVOKE UPDATE ("status", "undecided_count", "version", "updated_at", "updated_by", "confirmed_at", "confirmed_by", "voided_at", "voided_by", "void_reason") ON TABLE "shipping"."courier_invoices" FROM "mondapac_app";

ALTER TABLE "shipping"."courier_invoice_lines"
  DROP CONSTRAINT "courier_invoice_lines_counts_check",
  DROP CONSTRAINT "courier_invoice_lines_file_kind_check",
  DROP CONSTRAINT "courier_invoice_lines_decided_check",
  DROP CONSTRAINT "courier_invoice_lines_decision_result_check",
  DROP CONSTRAINT "courier_invoice_lines_decision_check";

UPDATE "shipping"."courier_invoice_lines" SET "decision" = 'disputed' WHERE "decision" = 'closed';

ALTER TABLE "shipping"."courier_invoice_lines"
  ADD CONSTRAINT "courier_invoice_lines_decision_check" CHECK ("decision" IN ('accepted', 'disputed')),
  ADD CONSTRAINT "courier_invoice_lines_counts_check" CHECK (NOT "counts" OR ("booking_id" IS NOT NULL AND "decision" IS DISTINCT FROM 'disputed')),
  DROP COLUMN "decided_by",
  DROP COLUMN "decided_at",
  DROP COLUMN "file_kind";

ALTER TABLE "shipping"."courier_invoices"
  DROP CONSTRAINT "courier_invoices_void_reason_check",
  DROP CONSTRAINT "courier_invoices_voided_check",
  DROP CONSTRAINT "courier_invoices_confirmed_total_check",
  DROP CONSTRAINT "courier_invoices_confirmed_status_check",
  DROP CONSTRAINT "courier_invoices_confirmed_pair_check",
  DROP COLUMN "void_reason",
  DROP COLUMN "voided_by",
  DROP COLUMN "voided_at",
  DROP COLUMN "confirmed_by",
  DROP COLUMN "confirmed_at";
