-- Reverses 20261225042000_shipping_courier_invoices. Never run this against production after launch:
-- it drops every courier invoice, its lines and the remembered layouts.
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, UPDATE ("mapping", "updated_at", "updated_by") ON TABLE "shipping"."courier_invoice_layouts" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "shipping"."courier_invoice_lines" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "shipping"."courier_invoices" FROM "mondapac_app";

DROP TABLE "shipping"."courier_invoice_layouts";
DROP TABLE "shipping"."courier_invoice_lines";
DROP TABLE "shipping"."courier_invoices";
DROP INDEX "shipping"."carrier_bookings_market_id_id_key";
