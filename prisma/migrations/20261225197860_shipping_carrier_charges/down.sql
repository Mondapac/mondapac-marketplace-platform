-- Reverses 20261225197860_shipping_carrier_charges. The recorded charges are lost (the courier's own
-- list holds them still), and so are the charged quotes and the over-cap marks, which no list gives back.
SET lock_timeout = '5s';
ALTER TABLE "reporting"."delivery_costs"
  DROP CONSTRAINT "delivery_costs_price_source_check",
  DROP COLUMN "price_source";
DROP TABLE "shipping"."carrier_charge_cursors";
DROP TABLE "shipping"."carrier_charges";
ALTER TABLE "shipping"."carrier_bookings"
  DROP CONSTRAINT "carrier_bookings_charged_quote_check",
  DROP COLUMN "charges_over_cap_at",
  DROP COLUMN "charges_recorded_at",
  DROP COLUMN "charged_quote_currency",
  DROP COLUMN "charged_quote";
