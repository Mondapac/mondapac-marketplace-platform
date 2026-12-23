-- Reverses 20261224010000_blog_category_tree. Never run this against production after launch: it
-- drops every category's parent, switch, cover, merge and archive marks, its page texts and its old
-- slugs. The grants first, then the triggers and functions, then the table, then the columns
-- (which drops their checks, indexes and foreign keys).
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, DELETE ON TABLE "blog"."category_redirects" FROM "mondapac_app";
REVOKE UPDATE ("description", "seo_title", "seo_description") ON TABLE "blog"."category_names" FROM "mondapac_app";
REVOKE UPDATE ("slug", "parent_id", "shown", "cover_image_id", "merged_into_id", "merged_at", "archived_at") ON TABLE "blog"."categories" FROM "mondapac_app";

DROP TRIGGER "category_redirects_slug_not_a_category" ON "blog"."category_redirects";
DROP FUNCTION "blog"."category_redirects_guard_slug"();
DROP TRIGGER "categories_slug_not_a_redirect" ON "blog"."categories";
DROP FUNCTION "blog"."categories_guard_slug"();
DROP TRIGGER "categories_tree" ON "blog"."categories";
DROP FUNCTION "blog"."categories_guard_tree"();

DROP TABLE "blog"."category_redirects";

ALTER TABLE "blog"."category_names"
  DROP COLUMN "description",
  DROP COLUMN "seo_title",
  DROP COLUMN "seo_description";

ALTER TABLE "blog"."categories"
  DROP CONSTRAINT "categories_market_id_parent_id_fkey",
  DROP CONSTRAINT "categories_market_id_merged_into_id_fkey",
  DROP CONSTRAINT "categories_market_id_cover_image_id_fkey",
  DROP COLUMN "parent_id",
  DROP COLUMN "shown",
  DROP COLUMN "cover_image_id",
  DROP COLUMN "merged_into_id",
  DROP COLUMN "merged_at",
  DROP COLUMN "archived_at";
