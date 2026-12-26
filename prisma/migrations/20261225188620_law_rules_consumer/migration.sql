-- Law and tax rules of consumers (ADR-0076, PR R3): when an earlier price may be shown, the limits and
-- quiet hours of marketing messages, and the days of notice of the points program and of the plans.
--   settings.law_rule_versions: the values check names the four new rules too. It replaces the check of
--   20261225188610 and holds every rule of main.
--   loyalty.program_versions: the shortest notice the rule allows (30 days) in place of 60. The rule in
--   force is judged by the code; the row keeps the start that buyers were told.
--   memberships.plan_schedules: the days of notice a start was decided with, so that a later change of
--   the rule never refuses a start that members were told. The default is what every row until now was
--   decided with, and what a node of the release before writes.
-- Each table is small; the checks are validated after they are added, which blocks no write.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- AlterTable
ALTER TABLE "memberships"."plan_schedules" ADD COLUMN "notice_days" INTEGER NOT NULL DEFAULT 30;

-- Hand-written: the limits of the rule `plan-notice`.
ALTER TABLE "memberships"."plan_schedules"
  ADD CONSTRAINT "plan_schedules_notice_days_check" CHECK ("notice_days" BETWEEN 14 AND 365) NOT VALID;

-- Hand-written: in hours, because days would follow the time zone of the session.
ALTER TABLE "loyalty"."program_versions"
  DROP CONSTRAINT "program_versions_notice_check",
  ADD CONSTRAINT "program_versions_notice_check" CHECK (
    NOT "worse" OR "effective_from" >= "published_at" + INTERVAL '720 hours') NOT VALID;

-- Hand-written: every rule names its exact values and their limits, the same as the registry in
-- modules/settings/domain/law-rules.ts.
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
      WHEN "rule" = 'marketing-mail' THEN
        "values" - 'maxMessages' - 'perDays' - 'quietFrom' - 'quietUntil' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'maxMessages', 1, 2)
        AND "settings"."law_rule_number_fits"("values" -> 'perDays', 1, 30)
        AND "settings"."law_rule_number_fits"("values" -> 'quietFrom', 0, 1439)
        AND "settings"."law_rule_number_fits"("values" -> 'quietUntil', 0, 1439)
        AND ("values" -> 'quietFrom') <> ("values" -> 'quietUntil')
      WHEN "rule" = 'plan-notice' THEN "values" - 'days' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'days', 14, 365)
      WHEN "rule" = 'points-notice' THEN "values" - 'days' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'days', 30, 365)
      WHEN "rule" = 'tax-year' THEN "values" - 'startMonth' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'startMonth', 1, 12)
      WHEN "rule" = 'was-price' THEN "values" - 'windowDays' - 'minDaysAtPrice' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'windowDays', 30, 365)
        AND "settings"."law_rule_number_fits"("values" -> 'minDaysAtPrice', 1, 365)
        AND ("values" -> 'minDaysAtPrice') <= ("values" -> 'windowDays')
      ELSE false
    END) NOT VALID;

COMMIT;

ALTER TABLE "memberships"."plan_schedules" VALIDATE CONSTRAINT "plan_schedules_notice_days_check";
ALTER TABLE "loyalty"."program_versions" VALIDATE CONSTRAINT "program_versions_notice_check";
ALTER TABLE "settings"."law_rule_versions" VALIDATE CONSTRAINT "law_rule_versions_values_check";
