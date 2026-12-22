-- Reverses 20261222040000_catalog_category_allergen_presets. Drops every category allergen preset;
-- run it again to start empty.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "catalog"."category_allergen_presets";
