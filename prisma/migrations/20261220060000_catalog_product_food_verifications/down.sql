-- Reverses 20261220060000_catalog_product_food_verifications. Development and CI only: every
-- "last verified" date is lost (rows come back at the next publish or confirmation).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "catalog"."product_food_verifications";
