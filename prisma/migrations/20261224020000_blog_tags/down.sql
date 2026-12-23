-- Reverses 20261224020000_blog_tags. Never run this against production after launch: it drops every
-- tag's names in other languages, description, hidden switch, merge marks and old slugs. The grants
-- first, then the triggers and functions, then the tables, then the columns (which drops their
-- checks, indexes and foreign keys).
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, DELETE ON TABLE "blog"."tag_redirects" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE, UPDATE ("name", "description") ON TABLE "blog"."tag_names" FROM "mondapac_app";
REVOKE UPDATE ("slug", "description", "hidden", "merged_into_id", "merged_at", "updated_at", "updated_by") ON TABLE "blog"."tags" FROM "mondapac_app";

DROP TRIGGER "tag_redirects_slug_not_a_tag" ON "blog"."tag_redirects";
DROP FUNCTION "blog"."tag_redirects_guard_slug"();
DROP TRIGGER "tags_slug_not_a_redirect" ON "blog"."tags";
DROP FUNCTION "blog"."tags_guard_slug"();
DROP TRIGGER "tags_merge" ON "blog"."tags";
DROP FUNCTION "blog"."tags_guard_merge"();

DROP TABLE "blog"."tag_redirects";
DROP TABLE "blog"."tag_names";

ALTER TABLE "blog"."tags"
  DROP CONSTRAINT "tags_market_id_merged_into_id_fkey",
  DROP COLUMN "description",
  DROP COLUMN "hidden",
  DROP COLUMN "merged_into_id",
  DROP COLUMN "merged_at",
  DROP COLUMN "updated_at",
  DROP COLUMN "updated_by";
