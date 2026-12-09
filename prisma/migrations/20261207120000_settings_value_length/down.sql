-- Reverses 20261207120000_settings_value_length: the value checks go back to 64 characters. Rows
-- of the settings table with a longer value are deleted first; the insert-only history cannot be
-- edited, so a database whose history already holds a longer value cannot go back (it needs the
-- history trigger lifted by the owner first).
SET lock_timeout = '5s';

DELETE FROM "settings"."market_settings" WHERE char_length("value") > 64;

ALTER TABLE "settings"."market_settings"
  DROP CONSTRAINT "market_settings_value_check",
  ADD CONSTRAINT "market_settings_value_check" CHECK (char_length("value") BETWEEN 1 AND 64);

ALTER TABLE "settings"."market_setting_history"
  DROP CONSTRAINT "market_setting_history_value_check",
  DROP CONSTRAINT "market_setting_history_previous_value_check",
  ADD CONSTRAINT "market_setting_history_value_check" CHECK (char_length("value") BETWEEN 1 AND 64),
  ADD CONSTRAINT "market_setting_history_previous_value_check" CHECK ("previous_value" IS NULL OR char_length("previous_value") BETWEEN 1 AND 64);
