SET lock_timeout = '5s';
-- Reverses 20261225187400_promotions_free_delivery_switch. The switch, the edited default amount
-- and the version are lost; the mode, the sellers' and the zones' amounts stay.

ALTER TABLE "promotions"."free_shipping_modes"
  DROP COLUMN "version",
  DROP COLUMN "enabled",
  DROP COLUMN "default_threshold_minor";
