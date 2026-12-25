-- Reverses 20261225115500_marketing_campaign_budget. What campaigns spent and notices not yet
-- relayed are lost; the promotions keep their own spend. The settings value checks go back to 400
-- characters: rows of the settings table with a longer value are deleted first (they then use the
-- default); the insert-only history cannot be edited, so a database whose history already holds a
-- longer value cannot go back (it needs the history trigger lifted by the owner first).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DELETE FROM "settings"."market_settings" WHERE char_length("value") > 400;

ALTER TABLE "settings"."market_settings"
  DROP CONSTRAINT "market_settings_value_check",
  ADD CONSTRAINT "market_settings_value_check" CHECK (char_length("value") BETWEEN 1 AND 400);

ALTER TABLE "settings"."market_setting_history"
  DROP CONSTRAINT "market_setting_history_value_check",
  DROP CONSTRAINT "market_setting_history_previous_value_check",
  ADD CONSTRAINT "market_setting_history_value_check" CHECK (char_length("value") BETWEEN 1 AND 400),
  ADD CONSTRAINT "market_setting_history_previous_value_check" CHECK ("previous_value" IS NULL OR char_length("previous_value") BETWEEN 1 AND 400);

REVOKE SELECT, INSERT, UPDATE ("published_at") ON TABLE "marketing"."outbox" FROM "mondapac_app";
DROP TABLE "marketing"."outbox";

DROP INDEX "marketing"."campaigns_market_id_status_ends_at_idx";

ALTER TABLE "marketing"."campaign_promotions"
  DROP COLUMN "spent_from_minor",
  DROP COLUMN "spent_minor";
ALTER TABLE "marketing"."campaigns"
  DROP COLUMN "budget_level",
  DROP COLUMN "spent_checked_at",
  DROP COLUMN "spent_minor",
  DROP COLUMN "spent_unlinked_minor";
