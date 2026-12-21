-- Reverses 20261220150000_catalog_diet_report_retention. Development and CI only, never run in
-- production: reports whose account was erased are deleted (the column becomes NOT NULL again), and the abuse signal is lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE UPDATE ("account_id"), DELETE ON TABLE "catalog"."product_diet_reports" FROM "mondapac_app";
DROP TRIGGER "product_diet_reports_guard" ON "catalog"."product_diet_reports";
DROP FUNCTION "catalog"."product_diet_reports_guard"();

DELETE FROM "catalog"."product_diet_reports" WHERE "account_id" IS NULL;

CREATE TRIGGER "product_diet_reports_no_update_delete" BEFORE UPDATE OR DELETE
  ON "catalog"."product_diet_reports"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();

DROP INDEX "catalog"."product_diet_reports_market_id_reported_at_idx";
ALTER TABLE "catalog"."product_diet_reports" DROP COLUMN "reopened_approval",
ALTER COLUMN "account_id" SET NOT NULL;
