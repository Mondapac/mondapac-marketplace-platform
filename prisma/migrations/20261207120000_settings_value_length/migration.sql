-- Social media links and the ABN are stored as Market settings (footer social settings): a link is
-- longer than the 64 characters the value checks allowed. The limit is now 400 characters, still
-- with at least one character (an unset link is the text `none`, never an empty value).
SET lock_timeout = '5s';

ALTER TABLE "settings"."market_settings"
  DROP CONSTRAINT "market_settings_value_check",
  ADD CONSTRAINT "market_settings_value_check" CHECK (char_length("value") BETWEEN 1 AND 400);

ALTER TABLE "settings"."market_setting_history"
  DROP CONSTRAINT "market_setting_history_value_check",
  DROP CONSTRAINT "market_setting_history_previous_value_check",
  ADD CONSTRAINT "market_setting_history_value_check" CHECK (char_length("value") BETWEEN 1 AND 400),
  ADD CONSTRAINT "market_setting_history_previous_value_check" CHECK ("previous_value" IS NULL OR char_length("previous_value") BETWEEN 1 AND 400);
