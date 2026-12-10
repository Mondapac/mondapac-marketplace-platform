SET lock_timeout = '5s';
-- Reverses 20261210040000_catalog_photo_studio_cutout_switch.

DROP TABLE "catalog"."photo_studio_cutout_runs";
ALTER TABLE "catalog"."photo_studio_settings"
  DROP CONSTRAINT "photo_studio_settings_cutout_daily_cap_check",
  DROP CONSTRAINT "photo_studio_settings_cutout_mode_check",
  DROP COLUMN "cutout_daily_cap",
  DROP COLUMN "cutout_mode";
