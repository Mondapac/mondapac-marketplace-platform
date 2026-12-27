-- Retention periods as law rules (ADR-0076): how long records are kept, and a stop of the clean-up.
--   settings.law_rule_versions: six more rules, each with a check of its own.
--   settings.law_rule_holds: the decisions to stop the clean-up of a rule (a legal hold) and to end that
--   stop. Append-only: the last decision of a rule counts, and a rule without one is not on hold.
--   catalog.product_diet_reports: its guard keeps a report for the least the rule allows, one year; the
--   period itself is the rule's.
-- A new, empty table; the checks are added to a table with a handful of rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "settings"."law_rule_holds" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "rule" VARCHAR(50) NOT NULL,
    "seq" INTEGER NOT NULL,
    "held" BOOLEAN NOT NULL,
    "effective_at" TIMESTAMPTZ(6) NOT NULL,
    "reason" TEXT NOT NULL,
    "decided_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by" UUID NOT NULL,

    CONSTRAINT "law_rule_holds_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "law_rule_holds_market_id_rule_seq_key" ON "settings"."law_rule_holds"("market_id", "rule", "seq");

-- Hand-written: a hold stops deleting at once; its end starts it again, so it waits the long notice.
ALTER TABLE "settings"."law_rule_holds"
  ADD CONSTRAINT "law_rule_holds_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "law_rule_holds_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "law_rule_holds_rule_check" CHECK ("rule" IN ('tax-status-evidence', 'seller-applications',
    'email-mark', 'sign-in-records', 'unverified-accounts', 'behaviour', 'diet-reports')),
  ADD CONSTRAINT "law_rule_holds_seq_check" CHECK ("seq" >= 1),
  ADD CONSTRAINT "law_rule_holds_reason_check" CHECK (
    char_length("reason") BETWEEN 10 AND 500 AND "reason" = btrim("reason")),
  ADD CONSTRAINT "law_rule_holds_effective_at_check" CHECK (
    ("held" AND "effective_at" = "decided_at")
    OR (NOT "held" AND "effective_at" >= "decided_at" + interval '720 hours'));

-- Hand-written: the decisions of a rule are numbered without a gap, each turns the one before it
-- around, and the first is a hold. Against the clock of the database too, as for the versions.
CREATE FUNCTION "settings"."guard_law_rule_hold"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."decided_at" BETWEEN clock_timestamp() - interval '5 minutes' AND clock_timestamp() + interval '1 minute'
    AND ((NEW."seq" = 1 AND NEW."held") OR EXISTS (
      SELECT 1 FROM "settings"."law_rule_holds" AS p
      WHERE p."market_id" = NEW."market_id" AND p."rule" = NEW."rule"
        AND p."seq" = NEW."seq" - 1 AND p."held" <> NEW."held"))
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'settings.law_rule_holds: this % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "law_rule_holds_guard" BEFORE INSERT ON "settings"."law_rule_holds"
  FOR EACH ROW EXECUTE FUNCTION "settings"."guard_law_rule_hold"();
CREATE TRIGGER "law_rule_holds_no_update_delete" BEFORE UPDATE OR DELETE ON "settings"."law_rule_holds"
  FOR EACH ROW EXECUTE FUNCTION "settings"."reject_mutation"();
CREATE TRIGGER "law_rule_holds_no_truncate" BEFORE TRUNCATE ON "settings"."law_rule_holds"
  FOR EACH STATEMENT EXECUTE FUNCTION "settings"."reject_mutation"();

-- Grants (database-designer): decisions are added, never changed or deleted.
GRANT SELECT, INSERT ON TABLE "settings"."law_rule_holds" TO "mondapac_app";

-- Hand-written: the new rules, the same limits as modules/settings/domain/law-rules.ts, and the list of
-- every rule's name.
ALTER TABLE "settings"."law_rule_versions"
  DROP CONSTRAINT "law_rule_versions_rule_check",
  ADD CONSTRAINT "law_rule_versions_rule_check" CHECK (
    "rule" IN ('behaviour', 'diet-reports', 'email-mark', 'invoice-limits', 'marketing-mail', 'plan-notice',
      'platform-discount-tax', 'points-notice', 'seller-applications', 'sign-in-records',
      'tax-status-evidence', 'tax-year', 'unverified-accounts', 'was-price')) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_seller_applications_check" CHECK (
    CASE WHEN "rule" <> 'seller-applications' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'unfinishedMonths' - 'rejectedMonths' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'unfinishedMonths', 1, 84)
        AND "settings"."law_rule_number_fits"("values" -> 'rejectedMonths', 1, 84)
    END) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_email_mark_check" CHECK (
    CASE WHEN "rule" <> 'email-mark' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'days' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'days', 62, 1830)
    END) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_sign_in_records_check" CHECK (
    CASE WHEN "rule" <> 'sign-in-records' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'days' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'days', 30, 730)
    END) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_unverified_accounts_check" CHECK (
    CASE WHEN "rule" <> 'unverified-accounts' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'days' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'days', 1, 90)
    END) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_behaviour_check" CHECK (
    CASE WHEN "rule" <> 'behaviour' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'accountMonths' - 'guestDays' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'accountMonths', 1, 24)
        AND "settings"."law_rule_number_fits"("values" -> 'guestDays', 1, 90)
    END) NOT VALID,
  ADD CONSTRAINT "law_rule_versions_diet_reports_check" CHECK (
    CASE WHEN "rule" <> 'diet-reports' THEN true
      WHEN jsonb_typeof("values") <> 'object' THEN false
      ELSE "values" - 'years' = '{}'::jsonb
        AND "settings"."law_rule_number_fits"("values" -> 'years', 1, 10)
    END) NOT VALID;
ALTER TABLE "settings"."law_rule_versions"
  VALIDATE CONSTRAINT "law_rule_versions_rule_check",
  VALIDATE CONSTRAINT "law_rule_versions_seller_applications_check",
  VALIDATE CONSTRAINT "law_rule_versions_email_mark_check",
  VALIDATE CONSTRAINT "law_rule_versions_sign_in_records_check",
  VALIDATE CONSTRAINT "law_rule_versions_unverified_accounts_check",
  VALIDATE CONSTRAINT "law_rule_versions_behaviour_check",
  VALIDATE CONSTRAINT "law_rule_versions_diet_reports_check";

-- Hand-written: the period of a diet report is a rule now; the guard keeps its lowest limit.
CREATE OR REPLACE FUNCTION "catalog"."product_diet_reports_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Only erasure makes an account id NULL: a new report always names its buyer.
    IF NEW."account_id" IS NULL THEN
      RAISE EXCEPTION 'catalog.product_diet_reports: a new report names its account'
        USING ERRCODE = 'not_null_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Account erasure only: the account id goes, every other column (also one added later)
    -- stays as it was.
    IF OLD."account_id" IS NOT NULL AND NEW."account_id" IS NULL
       AND (to_jsonb(NEW) - 'account_id') = (to_jsonb(OLD) - 'account_id') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'catalog.product_diet_reports: only the erasure of account_id may change a report'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- DELETE: the retention purge only, whose period is the law rule `diet-reports`; no rule
  -- goes below one year.
  IF OLD."reported_at" < now() - interval '1 year' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'catalog.product_diet_reports: a report is kept for at least one year'
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

COMMIT;
