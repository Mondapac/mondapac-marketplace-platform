-- Reverses 20261225188620_law_rules_consumer. Refused once a version of a new rule was made (the table
-- keeps its rows), and while a change of points or plans was decided with another notice than before.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "settings"."law_rule_versions", "loyalty"."program_versions", "memberships"."plan_schedules"
  IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "settings"."law_rule_versions"
    WHERE "rule" IN ('marketing-mail', 'plan-notice', 'points-notice', 'was-price')
  ) THEN
    RAISE EXCEPTION 'settings.law_rule_versions: a consumer rule was changed; this migration cannot be reversed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "memberships"."plan_schedules" WHERE "notice_days" <> 30 AND "state" <> 'closed'
  ) THEN
    RAISE EXCEPTION 'memberships.plan_schedules: a start waits that was decided with another notice; cancel it first';
  END IF;
END; $$;

ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_values_check",
  ADD CONSTRAINT "law_rule_versions_values_check" CHECK (
    CASE
      WHEN jsonb_typeof("values") <> 'object' THEN false
      WHEN "rule" = 'gst-evidence' THEN "values" - 'retentionDays' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'retentionDays', 1827, 7305)
      WHEN "rule" = 'invoice-limits' THEN "values" - 'requiredMinor' - 'buyerDetailsMinor' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'requiredMinor', 0, 100000000)
        AND "settings"."law_rule_number_fits"("values" -> 'buyerDetailsMinor', 0, 100000000)
        AND ("values" -> 'requiredMinor') <= ("values" -> 'buyerDetailsMinor')
      WHEN "rule" = 'tax-year' THEN "values" - 'startMonth' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'startMonth', 1, 12)
      ELSE false
    END);

ALTER TABLE "loyalty"."program_versions"
  DROP CONSTRAINT "program_versions_notice_check",
  ADD CONSTRAINT "program_versions_notice_check" CHECK (
    NOT "worse" OR "effective_from" >= "published_at" + INTERVAL '1440 hours');

ALTER TABLE "memberships"."plan_schedules" DROP COLUMN "notice_days";

COMMIT;
