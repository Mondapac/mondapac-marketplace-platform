-- Reverses 20261210120000_catalog_category_age_rules. Drops every category age rule; run it again
-- to start empty.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "catalog"."category_age_rules";
