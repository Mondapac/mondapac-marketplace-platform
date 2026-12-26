SET lock_timeout = '5s';
-- Reverses 20261225186820_promotions_free_delivery_switch. The switch, the edited default amount
-- and the version are lost; the mode, the sellers' and the zones' amounts stay.
-- The code before this migration knows no switch: free delivery then applies again in every Market
-- whose tax gate (promotions.gstRulingConfirmed) is open, also where an admin had turned it off.
-- Turn promotions off in such a Market first.

ALTER TABLE "promotions"."free_shipping_modes"
  DROP COLUMN "version",
  DROP COLUMN "enabled",
  DROP COLUMN "default_threshold_minor";
