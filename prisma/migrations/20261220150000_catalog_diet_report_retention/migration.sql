-- Diet and allergen plan, after DA2 part 4: retention, account erasure and the abuse signal of the
-- buyer reports of a mistake in food facts (catalog.product_diet_reports; FE-20261220-diet-report-
-- retention-erasure, FE-20261220-diet-report-abuse-signal). The table stops being strictly
-- insert-only, with two documented exceptions its guard allows:
-- - account erasure sets "account_id" to NULL (nothing else of the row changes);
-- - the retention purge deletes a report two years after it was made (owner decision 2026-12-20).
-- Every other UPDATE and DELETE, and every TRUNCATE, is still refused. Existing rows: account ids
-- kept, "reopened_approval" false (the signal starts now).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "catalog"."product_diet_reports" ALTER COLUMN "account_id" DROP NOT NULL,
ADD COLUMN     "reopened_approval" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex (a plain build: the table is one day old and small; a large table needs
-- CONCURRENTLY in a migration of its own)
CREATE INDEX "product_diet_reports_market_id_reported_at_idx" ON "catalog"."product_diet_reports"("market_id", "reported_at");

-- Hand-written (database-designer): the guard replaces the insert-only row trigger. The retention
-- below ('2 years') mirrors DIET_REPORT_RETENTION_YEARS in apps/api/src/modules/catalog/domain/
-- diet-report.ts; changing one needs a new migration that changes the other (a db-spec pins both).
DROP TRIGGER "product_diet_reports_no_update_delete" ON "catalog"."product_diet_reports";

CREATE FUNCTION "catalog"."product_diet_reports_guard"() RETURNS trigger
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
  -- DELETE: the retention purge only, for a report older than two years.
  IF OLD."reported_at" < now() - interval '2 years' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'catalog.product_diet_reports: a report is kept for two years'
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "product_diet_reports_guard" BEFORE INSERT OR UPDATE OR DELETE
  ON "catalog"."product_diet_reports"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."product_diet_reports_guard"();

-- Grants (least privilege): erasure changes one column; the purge deletes.
GRANT UPDATE ("account_id"), DELETE ON TABLE "catalog"."product_diet_reports" TO "mondapac_app";
