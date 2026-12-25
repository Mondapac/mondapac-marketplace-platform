-- Validates the CHECKs of 20261225200400_shipping_courier_invoice_gst, apart from it so that the scan
-- holds no lock that blocks reads or writes. Every older row meets them: its new columns are empty,
-- and a GST it has was added to its amount.
SET lock_timeout = '5s';

ALTER TABLE "shipping"."courier_invoices" VALIDATE CONSTRAINT "courier_invoices_no_gst_check";
ALTER TABLE "shipping"."courier_invoices" VALIDATE CONSTRAINT "courier_invoices_gst_entered_check";
ALTER TABLE "shipping"."courier_invoices" VALIDATE CONSTRAINT "courier_invoices_gst_entered_total_check";
ALTER TABLE "shipping"."courier_invoices" VALIDATE CONSTRAINT "courier_invoices_gst_entered_reason_check";
ALTER TABLE "shipping"."courier_invoice_lines" VALIDATE CONSTRAINT "courier_invoice_lines_gst_check";
