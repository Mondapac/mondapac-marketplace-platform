-- Reverses 20261220050000_catalog_product_diet_reports. Development and CI only: every buyer report
-- is lost (the Diet review rows they opened stay, with the reason buyer-report).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "catalog"."product_diet_reports";
DROP INDEX "catalog"."product_diet_reviews_market_id_id_key";
