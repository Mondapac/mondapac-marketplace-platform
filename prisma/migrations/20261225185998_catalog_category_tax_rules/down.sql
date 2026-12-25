-- Reverses 20261225185998_catalog_category_tax_rules. Drops every category tax rule with its
-- history and the open drafts; no product changes (a rule is only a starting value).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "catalog"."category_tax_drafts";
DROP TABLE "catalog"."category_tax_rule_revisions";
DROP TABLE "catalog"."category_tax_rules";
