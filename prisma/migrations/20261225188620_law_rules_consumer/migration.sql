-- Law and tax rules of consumers (ADR-0076, PR R3): when an earlier price may be shown, the limits and
-- quiet hours of marketing messages, and the days of notice of the points program and of the plans.
--   settings.law_rule_versions: a check of its own per rule, and the list of names, which holds every
--   rule of main too.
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
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('invoice-limits', 'marketing-mail', 'plan-notice', 'points-notice', 'tax-status-evidence', 'tax-year',
      'was-price')) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_marketing_mail_check" CHECK (
    CASE WHEN "rule" <> 'marketing-mail' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'maxMessages' - 'perDays' - 'quietFrom' - 'quietUntil' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'maxMessages', 1, 2)
        AND "settings"."law_rule_number_fits"("values" -> 'perDays', 1, 30)
        AND "settings"."law_rule_number_fits"("values" -> 'quietFrom', 0, 1439)
        AND "settings"."law_rule_number_fits"("values" -> 'quietUntil', 0, 1439)
        AND ("values" -> 'quietFrom') <> ("values" -> 'quietUntil')
    END) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_plan_notice_check" CHECK (
    CASE WHEN "rule" <> 'plan-notice' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'days' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'days', 14, 365)
    END) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_points_notice_check" CHECK (
    CASE WHEN "rule" <> 'points-notice' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'days' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'days', 30, 365)
    END) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_was_price_check" CHECK (
    CASE WHEN "rule" <> 'was-price' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'windowDays' - 'minDaysAtPrice' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'windowDays', 30, 365)
        AND "settings"."law_rule_number_fits"("values" -> 'minDaysAtPrice', 1, 365)
        AND ("values" -> 'minDaysAtPrice') <= ("values" -> 'windowDays')
    END) NOT VALID;

COMMIT;

ALTER TABLE "memberships"."plan_schedules" VALIDATE CONSTRAINT "plan_schedules_notice_days_check";
ALTER TABLE "loyalty"."program_versions" VALIDATE CONSTRAINT "program_versions_notice_check";
ALTER TABLE "settings"."law_rule_versions"
  VALIDATE CONSTRAINT "law_rule_versions_rule_check",
  VALIDATE CONSTRAINT "law_rule_versions_marketing_mail_check",
  VALIDATE CONSTRAINT "law_rule_versions_plan_notice_check",
  VALIDATE CONSTRAINT "law_rule_versions_points_notice_check",
  VALIDATE CONSTRAINT "law_rule_versions_was_price_check";
