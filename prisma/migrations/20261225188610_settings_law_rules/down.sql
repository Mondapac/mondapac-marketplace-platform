-- Reverses 20261225188610_settings_law_rules. Refused once a version has started: the release before
-- would go back to the Market's configuration without a word. Not yet started ones and the
-- cancelled history are lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "settings"."law_rule_versions"
    WHERE "cancelled_at" IS NULL AND "starts_at" <= clock_timestamp() + interval '1 minute'
  ) THEN
    RAISE EXCEPTION 'settings.law_rule_versions: a rule has started; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "settings"."law_rule_versions";
DROP FUNCTION "settings"."guard_law_rule_version"();
DROP FUNCTION "settings"."law_rule_number_fits"(jsonb, bigint, bigint);

COMMIT;
