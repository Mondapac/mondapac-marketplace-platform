-- Decisions, Confirm and Void of courier invoices (delivery cost report, phase 3, PR 3.2).
--  1. `courier_invoices`: who confirmed or voided it and when, and the reason of a void.
--  2. `courier_invoice_lines`: who decided and when; `file_kind`, the kind the file gave when an
--     admin named another one, so that Undo can put it back; the decision `closed`, a disputed charge
--     that was settled without the platform paying it.
--  3. Column grants: the application may write what these use cases change and nothing else.
-- Additive. No row is confirmed or voided before this migration: nothing could update one.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "shipping"."courier_invoices"
  ADD COLUMN "confirmed_at" TIMESTAMPTZ(6),
  ADD COLUMN "confirmed_by" UUID,
  ADD COLUMN "voided_at" TIMESTAMPTZ(6),
  ADD COLUMN "voided_by" UUID,
  ADD COLUMN "void_reason" VARCHAR(500);

-- AlterTable
ALTER TABLE "shipping"."courier_invoice_lines"
  ADD COLUMN "file_kind" TEXT,
  ADD COLUMN "decided_at" TIMESTAMPTZ(6),
  ADD COLUMN "decided_by" UUID;

ALTER TABLE "shipping"."courier_invoices"
  ADD CONSTRAINT "courier_invoices_confirmed_pair_check" CHECK (("confirmed_at" IS NULL) = ("confirmed_by" IS NULL)),
  -- A voided invoice keeps when it was confirmed, if it ever was.
  ADD CONSTRAINT "courier_invoices_confirmed_status_check" CHECK (CASE "status" WHEN 'open' THEN "confirmed_at" IS NULL WHEN 'confirmed' THEN "confirmed_at" IS NOT NULL ELSE TRUE END),
  ADD CONSTRAINT "courier_invoices_confirmed_total_check" CHECK ("status" <> 'confirmed' OR "total_minor" = "file_total_minor"),
  ADD CONSTRAINT "courier_invoices_voided_check" CHECK (("status" = 'voided') = ("voided_at" IS NOT NULL) AND ("voided_at" IS NULL) = ("voided_by" IS NULL) AND ("voided_at" IS NULL) = ("void_reason" IS NULL)),
  ADD CONSTRAINT "courier_invoices_void_reason_check" CHECK ("void_reason" = btrim("void_reason") AND "void_reason" <> '');

ALTER TABLE "shipping"."courier_invoice_lines"
  DROP CONSTRAINT "courier_invoice_lines_decision_check",
  DROP CONSTRAINT "courier_invoice_lines_counts_check",
  ADD CONSTRAINT "courier_invoice_lines_decision_check" CHECK ("decision" IN ('accepted', 'disputed', 'closed')),
  -- A matched line needs no decision; a charge of no known delivery, or billed already, is never accepted.
  ADD CONSTRAINT "courier_invoice_lines_decision_result_check" CHECK ("decision" IS NULL OR ("result" <> 'matched' AND ("decision" <> 'accepted' OR "result" IN ('price-different', 'extra-charge')))),
  ADD CONSTRAINT "courier_invoice_lines_decided_check" CHECK (("decision" IS NULL) = ("decided_at" IS NULL) AND ("decided_at" IS NULL) = ("decided_by" IS NULL)),
  ADD CONSTRAINT "courier_invoice_lines_file_kind_check" CHECK ("file_kind" IN ('delivery', 'waiting', 'return', 'cancel', 'adjustment', 'other')),
  -- What counts is a charge of a known delivery that matched or was accepted.
  ADD CONSTRAINT "courier_invoice_lines_counts_check" CHECK (NOT "counts" OR ("booking_id" IS NOT NULL AND ("result" = 'matched' OR "decision" IS NOT DISTINCT FROM 'accepted')));

GRANT UPDATE ("status", "undecided_count", "version", "updated_at", "updated_by", "confirmed_at", "confirmed_by", "voided_at", "voided_by", "void_reason") ON TABLE "shipping"."courier_invoices" TO "mondapac_app";
GRANT UPDATE ("kind", "file_kind", "result", "decision", "decided_at", "decided_by", "counts") ON TABLE "shipping"."courier_invoice_lines" TO "mondapac_app";
