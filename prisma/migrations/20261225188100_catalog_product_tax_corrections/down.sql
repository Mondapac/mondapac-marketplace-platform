-- Reverses 20261225188100_catalog_product_tax_corrections: a development rollback. The batches go
-- with their tables; the corrected products keep their published revisions. The acceptances a
-- correction made cannot be deleted, so the rollback refuses while one exists.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "catalog"."product_tax_acceptances" WHERE "source" = 'correction') THEN
    RAISE EXCEPTION 'corrected products with an accepted difference exist; this migration cannot be rolled back';
  END IF;
END
$$;

DROP TABLE "catalog"."product_tax_correction_items";
DROP TABLE "catalog"."product_tax_corrections";

ALTER TABLE "catalog"."product_tax_acceptances"
  DROP CONSTRAINT "product_tax_acceptances_source_check",
  ADD CONSTRAINT "product_tax_acceptances_source_check" CHECK ("source" IN ('review', 'list')) NOT VALID;
ALTER TABLE "catalog"."product_tax_acceptances"
  VALIDATE CONSTRAINT "product_tax_acceptances_source_check";
