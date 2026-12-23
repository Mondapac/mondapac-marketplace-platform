-- Blog upgrade PR 1.2: tags get names in every Market language with a short description, a hidden
-- switch, merge (one step, undoable) and a slug that may change with the old one kept as a
-- redirect. Nothing about a version changes: a locked version keeps its tag ids, and a merged tag is
-- read through its successor pointer.
--  1. `tags`: description, hidden, merged_into_id with merged_at, updated_at/by (filled from the
--     creation for the tags there are).
--  2. `tag_names`: the name and description in each language other than the Market's default (the
--     default language's are `tags.name` and `tags.description`).
--  3. `tag_redirects`: the old slugs of a tag.
--  4. Triggers: a merge target is an active tag and a merge is one step, under a lock per Market; a
--     slug is a tag's or an old slug, never both, under a lock per Market and slug.
SET lock_timeout = '5s';


-- AlterTable
ALTER TABLE "blog"."tags" ADD COLUMN     "description" TEXT,
ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "merged_at" TIMESTAMPTZ(6),
ADD COLUMN     "merged_into_id" UUID,
ADD COLUMN     "updated_at" TIMESTAMPTZ(6),
ADD COLUMN     "updated_by" UUID;

-- Hand-written: the tags there are were last changed when they were made (at most 2,000 a Market).
UPDATE "blog"."tags" SET "updated_at" = "created_at", "updated_by" = "created_by";
ALTER TABLE "blog"."tags" ALTER COLUMN "updated_at" SET NOT NULL,
ALTER COLUMN "updated_by" SET NOT NULL;

-- CreateTable
CREATE TABLE "blog"."tag_names" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "tag_id" UUID NOT NULL,
    "locale" VARCHAR(35) NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,

    CONSTRAINT "tag_names_pkey" PRIMARY KEY ("market_id","tag_id","locale")
);

-- CreateTable
CREATE TABLE "blog"."tag_redirects" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "from_slug" TEXT NOT NULL,
    "tag_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tag_redirects_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tag_redirects_market_id_tag_id_idx" ON "blog"."tag_redirects"("market_id", "tag_id");

-- CreateIndex
CREATE UNIQUE INDEX "tag_redirects_market_id_from_slug_key" ON "blog"."tag_redirects"("market_id", "from_slug");

-- CreateIndex
CREATE INDEX "tags_market_id_merged_into_id_idx" ON "blog"."tags"("market_id", "merged_into_id");

-- AddForeignKey
ALTER TABLE "blog"."tags" ADD CONSTRAINT "tags_market_id_merged_into_id_fkey" FOREIGN KEY ("market_id", "merged_into_id") REFERENCES "blog"."tags"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blog"."tag_names" ADD CONSTRAINT "tag_names_market_id_tag_id_fkey" FOREIGN KEY ("market_id", "tag_id") REFERENCES "blog"."tags"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blog"."tag_redirects" ADD CONSTRAINT "tag_redirects_market_id_tag_id_fkey" FOREIGN KEY ("market_id", "tag_id") REFERENCES "blog"."tags"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written checks. A tag is never its own successor; the merge time goes with the pointer. The
-- names and descriptions follow the tag name's rule (trimmed, no markup, no control character, no
-- line break).
ALTER TABLE "blog"."tags"
  ADD CONSTRAINT "tags_merged_into_check" CHECK ("merged_into_id" IS DISTINCT FROM "id"),
  ADD CONSTRAINT "tags_merged_at_check" CHECK (("merged_into_id" IS NULL) = ("merged_at" IS NULL)),
  ADD CONSTRAINT "tags_description_check" CHECK (
    "description" = btrim("description") AND char_length("description") BETWEEN 1 AND 300
    AND "description" !~ E'[\\u0001-\\u0008\\u000A-\\u001F\\u007F-\\u009F<>]');

ALTER TABLE "blog"."tag_names"
  ADD CONSTRAINT "tag_names_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "tag_names_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "tag_names_locale_check" CHECK ("locale" ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$'),
  ADD CONSTRAINT "tag_names_name_check" CHECK (
    "name" = btrim("name") AND char_length("name") BETWEEN 1 AND 40
    AND "name" !~ E'[\\u0001-\\u0008\\u000A-\\u001F\\u007F-\\u009F<>]'),
  ADD CONSTRAINT "tag_names_description_check" CHECK (
    "description" = btrim("description") AND char_length("description") BETWEEN 1 AND 300
    AND "description" !~ E'[\\u0001-\\u0008\\u000A-\\u001F\\u007F-\\u009F<>]');

ALTER TABLE "blog"."tag_redirects"
  ADD CONSTRAINT "tag_redirects_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "tag_redirects_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "tag_redirects_from_slug_check" CHECK (
    "from_slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("from_slug") BETWEEN 2 AND 40);

-- Hand-written: a merge in the database too. Every new tag and every change of a successor takes
-- one transaction lock per Market, so two editors' merges run one after the other and the second
-- one's checks (a new snapshot per statement in this volatile function) see the first one's rows.
--  (1) A merge target is an active tag (not merged itself).
--  (2) Nothing is merged into a merged tag (one step: the application points the earlier merges at
--      the new target first).
CREATE FUNCTION "blog"."tags_guard_merge"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- The same lock as the named statement `blog.lock-tags` (class 1712), which the application
  -- takes first in every tag write, before it reads or locks a row.
  PERFORM pg_advisory_xact_lock(1712::int4, hashtext(NEW."market_id" || ':' || NEW."tenant_id" || ':blog-tags'));
  IF NEW."merged_into_id" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."merged_into_id" IS DISTINCT FROM OLD."merged_into_id") THEN
    IF NOT EXISTS (
        SELECT 1 FROM "blog"."tags" t
         WHERE t."market_id" = NEW."market_id" AND t."id" = NEW."merged_into_id"
           AND t."merged_into_id" IS NULL) THEN
      RAISE EXCEPTION 'blog.tags: a merge target is an active tag'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "blog"."tags" s
                WHERE s."market_id" = NEW."market_id" AND s."merged_into_id" = NEW."id") THEN
      RAISE EXCEPTION 'blog.tags: a merge is one step; others are merged into this tag'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "tags_merge"
  BEFORE INSERT OR UPDATE OF "merged_into_id" ON "blog"."tags"
  FOR EACH ROW EXECUTE FUNCTION "blog"."tags_guard_merge"();

-- Hand-written: a slug is either a tag's or an old slug of a tag, never both. (A tag that takes back
-- its own old slug deletes that redirect first.) Both triggers take the same transaction lock on the
-- Market and slug, as the categories' slug triggers do.
CREATE FUNCTION "blog"."tags_guard_slug"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('blog.tag-slug:' || NEW."market_id" || ':' || NEW."slug", 0));
  IF EXISTS (SELECT 1 FROM "blog"."tag_redirects"
              WHERE "market_id" = NEW."market_id" AND "from_slug" = NEW."slug") THEN
    RAISE EXCEPTION 'blog.tags: the slug is an old slug of a tag' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "tags_slug_not_a_redirect"
  BEFORE INSERT OR UPDATE OF "slug" ON "blog"."tags"
  FOR EACH ROW EXECUTE FUNCTION "blog"."tags_guard_slug"();

CREATE FUNCTION "blog"."tag_redirects_guard_slug"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('blog.tag-slug:' || NEW."market_id" || ':' || NEW."from_slug", 0));
  IF EXISTS (SELECT 1 FROM "blog"."tags"
              WHERE "market_id" = NEW."market_id" AND "slug" = NEW."from_slug") THEN
    RAISE EXCEPTION 'blog.tag_redirects: the slug is a tag''s slug' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "tag_redirects_slug_not_a_tag"
  BEFORE INSERT ON "blog"."tag_redirects"
  FOR EACH ROW EXECUTE FUNCTION "blog"."tag_redirects_guard_slug"();

-- Grants. A tag now changes its slug, description, switch and merge marks, with who changed it and
-- when; its names in other languages are rewritten with it. An old slug is added, and deleted when
-- its tag takes it back or is deleted.
GRANT UPDATE ("slug", "description", "hidden", "merged_into_id", "merged_at", "updated_at", "updated_by") ON TABLE "blog"."tags" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE, UPDATE ("name", "description") ON TABLE "blog"."tag_names" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "blog"."tag_redirects" TO "mondapac_app";
