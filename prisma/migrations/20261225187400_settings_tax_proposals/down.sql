-- Reverses 20261225187400_settings_tax_proposals. The proposals go; the values that were approved stay
-- in settings.market_settings with their history, and the release before does not read them.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
REVOKE SELECT, INSERT, UPDATE ("state", "closed_at", "closed_by_account_id")
  ON TABLE "settings"."tax_setting_proposals" FROM "mondapac_app";
DROP TABLE "settings"."tax_setting_proposals";
DROP FUNCTION "settings"."tax_setting_proposals_guard_update"();
COMMIT;
