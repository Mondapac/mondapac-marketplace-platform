-- Reverses 20261219180000_catalog_product_diet_reviews. Development and CI only: every Diet review
-- row is lost (the permissive food facts of products that needed a review stay hidden until a new
-- review approves them).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "catalog"."product_diet_reviews";
DROP FUNCTION "catalog"."product_diet_reviews_guard"();
