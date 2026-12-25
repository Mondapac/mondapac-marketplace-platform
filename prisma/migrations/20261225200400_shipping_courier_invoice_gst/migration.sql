-- The GST of courier invoices, kept from the file (tax section, PR 0.7). The file itself is not kept.
--  1. `courier_invoices.no_gst`: an admin said the fleet charged no GST. False on every older row,
--     which is true to them: nobody could say it. A constant default rewrites no row.
--  2. `courier_invoices.gst_entered_*`: the GST of the whole invoice from its paper, with who, when
--     and why, for a file that did not state it. The lines stay null: unknown.
--  3. `courier_invoice_lines.gst_minor` may now also come from amounts that include GST. Older rows
--     stay as they are; an unknown GST is never worked out.
-- Additive. The CHECKs are validated by the next migration.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "shipping"."courier_invoices"
  ADD COLUMN "no_gst" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "gst_entered_minor" BIGINT,
  ADD COLUMN "gst_entered_at" TIMESTAMPTZ(6),
  ADD COLUMN "gst_entered_by" UUID,
  ADD COLUMN "gst_entered_reason" VARCHAR(500);

ALTER TABLE "shipping"."courier_invoices"
  ADD CONSTRAINT "courier_invoices_no_gst_check" CHECK (NOT "no_gst" OR (NOT "amounts_included_gst" AND "gst_entered_minor" IS NULL)) NOT VALID,
  ADD CONSTRAINT "courier_invoices_gst_entered_check" CHECK (("gst_entered_minor" IS NULL) = ("gst_entered_at" IS NULL) AND ("gst_entered_minor" IS NULL) = ("gst_entered_by" IS NULL) AND ("gst_entered_minor" IS NULL) = ("gst_entered_reason" IS NULL)) NOT VALID,
  -- Nothing, or less than the total and the same way round (a credit note is below zero).
  ADD CONSTRAINT "courier_invoices_gst_entered_total_check" CHECK ("gst_entered_minor" = 0 OR ("total_minor" > 0 AND "gst_entered_minor" > 0 AND "gst_entered_minor" < "total_minor") OR ("total_minor" < 0 AND "gst_entered_minor" < 0 AND "gst_entered_minor" > "total_minor")) NOT VALID,
  ADD CONSTRAINT "courier_invoices_gst_entered_reason_check" CHECK ("gst_entered_reason" = btrim("gst_entered_reason") AND "gst_entered_reason" <> '') NOT VALID;

ALTER TABLE "shipping"."courier_invoice_lines"
  -- The GST is a part of the billed amount and goes the same way.
  ADD CONSTRAINT "courier_invoice_lines_gst_check" CHECK ("gst_minor" = 0 OR ("gst_minor" > 0 AND "gst_minor" <= "billed_minor") OR ("gst_minor" < 0 AND "gst_minor" >= "billed_minor")) NOT VALID;

GRANT UPDATE ("gst_entered_minor", "gst_entered_at", "gst_entered_by", "gst_entered_reason") ON TABLE "shipping"."courier_invoices" TO "mondapac_app";
