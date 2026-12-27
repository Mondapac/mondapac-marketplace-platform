-- Reverses 20261225189700_was_price_days_on_sale: the triggers and their functions, then the tables.
-- The history of the switches and of the stock is lost; the present states are untouched.
SET lock_timeout = '5s';
DROP TRIGGER "availability_signals_log_change_update" ON "inventory"."availability_signals";
DROP TRIGGER "availability_signals_log_change_insert" ON "inventory"."availability_signals";
DROP FUNCTION "inventory"."availability_signals_log_change"();
DROP TRIGGER "offer_sell_units_log_switch_update" ON "catalog"."offer_sell_units";
DROP TRIGGER "offer_sell_units_log_switch_insert" ON "catalog"."offer_sell_units";
DROP FUNCTION "catalog"."offer_sell_units_log_switch"();
REVOKE SELECT, INSERT ON TABLE "inventory"."availability_changes" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "catalog"."offer_sell_unit_switches" FROM "mondapac_app";
DROP TABLE "inventory"."availability_changes";
DROP TABLE "catalog"."offer_sell_unit_switches";
