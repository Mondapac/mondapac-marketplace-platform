-- Blog upgrade PR 1.1: the categories become a tree of two levels with page texts, a cover, a
-- "Shown on site" switch, merge (one step, undoable) and archive, and a slug that may change with
-- the old one kept as a redirect. Nothing about a version changes: a locked version keeps its
-- category id, and a merged category is read through its successor pointer.
--  1. `categories`: parent_id, shown, cover_image_id, merged_into_id with merged_at, archived_at.
--  2. `category_names`: description, seo_title, seo_description per locale.
--  3. `category_redirects`: the old slugs of a category.
--  4. Triggers: the tree (two levels, an active parent, a one-step merge) under a lock per Market;
--     a slug is a category's or an old slug, never both, under a lock per Market and slug.
SET lock_timeout = '5s';


-- AlterTable
ALTER TABLE "blog"."categories" ADD COLUMN     "archived_at" TIMESTAMPTZ(6),
ADD COLUMN     "cover_image_id" UUID,
ADD COLUMN     "merged_at" TIMESTAMPTZ(6),
ADD COLUMN     "merged_into_id" UUID,
ADD COLUMN     "parent_id" UUID,
ADD COLUMN     "shown" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "blog"."category_names" ADD COLUMN     "description" TEXT,
ADD COLUMN     "seo_description" TEXT,
ADD COLUMN     "seo_title" TEXT;

-- CreateTable
CREATE TABLE "blog"."category_redirects" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "from_slug" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_redirects_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "category_redirects_market_id_category_id_idx" ON "blog"."category_redirects"("market_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "category_redirects_market_id_from_slug_key" ON "blog"."category_redirects"("market_id", "from_slug");

-- CreateIndex
CREATE INDEX "categories_market_id_parent_id_idx" ON "blog"."categories"("market_id", "parent_id");

-- CreateIndex
CREATE INDEX "categories_market_id_merged_into_id_idx" ON "blog"."categories"("market_id", "merged_into_id");

-- AddForeignKey
ALTER TABLE "blog"."categories" ADD CONSTRAINT "categories_market_id_parent_id_fkey" FOREIGN KEY ("market_id", "parent_id") REFERENCES "blog"."categories"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blog"."categories" ADD CONSTRAINT "categories_market_id_merged_into_id_fkey" FOREIGN KEY ("market_id", "merged_into_id") REFERENCES "blog"."categories"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blog"."categories" ADD CONSTRAINT "categories_market_id_cover_image_id_fkey" FOREIGN KEY ("market_id", "cover_image_id") REFERENCES "blog"."media"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blog"."category_redirects" ADD CONSTRAINT "category_redirects_market_id_category_id_fkey" FOREIGN KEY ("market_id", "category_id") REFERENCES "blog"."categories"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written checks. A category is active, merged or archived, never both; it is never its own
-- parent or successor. The page texts follow the name's rule (trimmed, no markup, no control
-- character, no line break).
ALTER TABLE "blog"."categories"
  ADD CONSTRAINT "categories_parent_check" CHECK ("parent_id" IS DISTINCT FROM "id"),
  ADD CONSTRAINT "categories_merged_into_check" CHECK ("merged_into_id" IS DISTINCT FROM "id"),
  ADD CONSTRAINT "categories_merged_at_check" CHECK (("merged_into_id" IS NULL) = ("merged_at" IS NULL)),
  ADD CONSTRAINT "categories_merged_or_archived_check" CHECK ("merged_into_id" IS NULL OR "archived_at" IS NULL);

ALTER TABLE "blog"."category_names"
  ADD CONSTRAINT "category_names_description_check" CHECK (
    "description" = btrim("description") AND char_length("description") BETWEEN 1 AND 300
    AND "description" !~ E'[\\u0001-\\u0008\\u000A-\\u001F\\u007F-\\u009F<>]'),
  ADD CONSTRAINT "category_names_seo_title_check" CHECK (
    "seo_title" = btrim("seo_title") AND char_length("seo_title") BETWEEN 1 AND 70
    AND "seo_title" !~ E'[\\u0001-\\u0008\\u000A-\\u001F\\u007F-\\u009F<>]'),
  ADD CONSTRAINT "category_names_seo_description_check" CHECK (
    "seo_description" = btrim("seo_description") AND char_length("seo_description") BETWEEN 1 AND 160
    AND "seo_description" !~ E'[\\u0001-\\u0008\\u000A-\\u001F\\u007F-\\u009F<>]');

ALTER TABLE "blog"."category_redirects"
  ADD CONSTRAINT "category_redirects_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "category_redirects_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "category_redirects_from_slug_check" CHECK (
    "from_slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("from_slug") BETWEEN 2 AND 60);

-- Hand-written: the tree, in the database too. Every change of a parent, a successor or the
-- archive mark (and every new category) takes one transaction lock per Market, so two editors'
-- moves run one after the other and the second one's checks (a new snapshot per statement in this
-- volatile function) see the first one's rows. Active = neither merged nor archived.
--  (1) An active subcategory's parent is an active top-level category.
--  (2) A category with an active subcategory is top-level and active.
--  (3) A merge target is active and nothing is merged into the merged category (one step: the
--      application points the earlier merges at the new target first).
CREATE FUNCTION "blog"."categories_guard_tree"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  active boolean := NEW."merged_into_id" IS NULL AND NEW."archived_at" IS NULL;
BEGIN
  -- The same lock as the named statement `blog.lock-categories` (class 1711), which the
  -- application takes first in every category write, before it reads.
  PERFORM pg_advisory_xact_lock(1711::int4, hashtext(NEW."market_id" || ':' || NEW."tenant_id" || ':blog-categories'));
  IF active AND NEW."parent_id" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "blog"."categories" p
       WHERE p."market_id" = NEW."market_id" AND p."id" = NEW."parent_id"
         AND p."parent_id" IS NULL AND p."merged_into_id" IS NULL AND p."archived_at" IS NULL) THEN
    RAISE EXCEPTION 'blog.categories: a subcategory''s parent is an active top-level category'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NOT active OR NEW."parent_id" IS NOT NULL) AND EXISTS (
      SELECT 1 FROM "blog"."categories" c
       WHERE c."market_id" = NEW."market_id" AND c."parent_id" = NEW."id"
         AND c."merged_into_id" IS NULL AND c."archived_at" IS NULL) THEN
    RAISE EXCEPTION 'blog.categories: a category with subcategories is an active top-level category'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."merged_into_id" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."merged_into_id" IS DISTINCT FROM OLD."merged_into_id") THEN
    IF NOT EXISTS (
        SELECT 1 FROM "blog"."categories" t
         WHERE t."market_id" = NEW."market_id" AND t."id" = NEW."merged_into_id"
           AND t."merged_into_id" IS NULL AND t."archived_at" IS NULL) THEN
      RAISE EXCEPTION 'blog.categories: a merge target is an active category'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "blog"."categories" s
                WHERE s."market_id" = NEW."market_id" AND s."merged_into_id" = NEW."id") THEN
      RAISE EXCEPTION 'blog.categories: a merge is one step; others are merged into this category'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "categories_tree"
  BEFORE INSERT OR UPDATE OF "parent_id", "merged_into_id", "archived_at" ON "blog"."categories"
  FOR EACH ROW EXECUTE FUNCTION "blog"."categories_guard_tree"();

-- Hand-written: a slug is either a category's or an old slug of a category, never both. (A
-- category that takes back its own old slug deletes that redirect first.) Both triggers take the
-- same transaction lock on the Market and slug, as the posts' slug triggers do.
CREATE FUNCTION "blog"."categories_guard_slug"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('blog.category-slug:' || NEW."market_id" || ':' || NEW."slug", 0));
  IF EXISTS (SELECT 1 FROM "blog"."category_redirects"
              WHERE "market_id" = NEW."market_id" AND "from_slug" = NEW."slug") THEN
    RAISE EXCEPTION 'blog.categories: the slug is an old slug of a category' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "categories_slug_not_a_redirect"
  BEFORE INSERT OR UPDATE OF "slug" ON "blog"."categories"
  FOR EACH ROW EXECUTE FUNCTION "blog"."categories_guard_slug"();

CREATE FUNCTION "blog"."category_redirects_guard_slug"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('blog.category-slug:' || NEW."market_id" || ':' || NEW."from_slug", 0));
  IF EXISTS (SELECT 1 FROM "blog"."categories"
              WHERE "market_id" = NEW."market_id" AND "slug" = NEW."from_slug") THEN
    RAISE EXCEPTION 'blog.category_redirects: the slug is a category''s slug' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "category_redirects_slug_not_a_category"
  BEFORE INSERT ON "blog"."category_redirects"
  FOR EACH ROW EXECUTE FUNCTION "blog"."category_redirects_guard_slug"();

-- Grants. A category now changes its slug, place, switch, cover, merge and archive marks; its names
-- and page texts are rewritten with it. An old slug is added, and deleted when its category takes
-- it back or is deleted.
GRANT UPDATE ("slug", "parent_id", "shown", "cover_image_id", "merged_into_id", "merged_at", "archived_at") ON TABLE "blog"."categories" TO "mondapac_app";
GRANT UPDATE ("description", "seo_title", "seo_description") ON TABLE "blog"."category_names" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "blog"."category_redirects" TO "mondapac_app";
