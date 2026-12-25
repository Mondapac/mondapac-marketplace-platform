-- Reverses 20261225200400_shipping_courier_invoice_gst. Never run this against production after
-- launch: the GST entered from the paper and "no GST" are lost. The GST of the lines stays.
SET lock_timeout = '5s';

REVOKE UPDATE ("gst_entered_minor", "gst_entered_at", "gst_entered_by", "gst_entered_reason") ON TABLE "shipping"."courier_invoices" FROM "mondapac_app";

ALTER TABLE "shipping"."courier_invoice_lines"
  DROP CONSTRAINT "courier_invoice_lines_gst_check";

ALTER TABLE "shipping"."courier_invoices"
  DROP CONSTRAINT "courier_invoices_gst_entered_reason_check",
  DROP CONSTRAINT "courier_invoices_gst_entered_total_check",
  DROP CONSTRAINT "courier_invoices_gst_entered_check",
  DROP CONSTRAINT "courier_invoices_no_gst_check",
  DROP COLUMN "gst_entered_reason",
  DROP COLUMN "gst_entered_by",
  DROP COLUMN "gst_entered_at",
  DROP COLUMN "gst_entered_minor",
  DROP COLUMN "no_gst";
