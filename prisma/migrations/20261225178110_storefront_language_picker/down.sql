-- Reverses 20261225178110_storefront_language_picker.
-- Development and CI only: the picker switch and its ticked languages are lost.
SET lock_timeout = '5s';

ALTER TABLE "storefront"."appearance_settings"
  DROP CONSTRAINT "appearance_settings_picker_languages_check",
  DROP COLUMN "picker_languages",
  DROP COLUMN "language_picker";
