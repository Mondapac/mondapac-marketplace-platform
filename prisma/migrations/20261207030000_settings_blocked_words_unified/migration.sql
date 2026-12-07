-- Unified blocked words, phase 2 (design design/content/blocked-words v4, section 2; owner «ساخت»
-- 6 Dec 2026):
-- 1. The categories of the Market's blocked words: a name per language and, for each area
--    (catalogue and shop texts, reviews and replies, the assistant), what the words do there.
-- 2. The list version: +1 with every change, read by each server to know when to read the list again.
-- 3. `settings.reviews_blocked_words` becomes `settings.blocked_words`, the one live list of the
--    Market: each word gets a category, a source (`base`: seeded from the Market file, `admin`) and an
--    optional note. The admins' words so far go to the starter category Profanity. The Market file's
--    starter words are seeded by the application (job `settings.seed-blocked-words`), not here: the
--    database does not know the Market file.
-- 4. The new keys `settings.content.view` and `.manage` go to every role that holds the matching
--    reviews key today (design section 5).
SET lock_timeout = '5s';

-- 1. Categories.
CREATE TABLE "settings"."blocked_word_categories" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(32),
    "names" JSONB NOT NULL,
    "catalogue_action" VARCHAR(8) NOT NULL,
    "reviews_action" VARCHAR(8) NOT NULL,
    "assistant_action" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "archived_at" TIMESTAMPTZ(6),
    "archived_by_account_id" UUID,

    CONSTRAINT "blocked_word_categories_pkey" PRIMARY KEY ("market_id","id")
);

-- One starter category of a code per Market (the seed adds a missing one, never a second).
CREATE UNIQUE INDEX "blocked_word_categories_code_key" ON "settings"."blocked_word_categories"
  ("market_id", "code") WHERE "code" IS NOT NULL;

ALTER TABLE "settings"."blocked_word_categories"
  ADD CONSTRAINT "blocked_word_categories_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "blocked_word_categories_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "blocked_word_categories_code_check" CHECK ("code" IS NULL OR "code" ~ '^[a-z][a-z-]{1,31}$'),
  ADD CONSTRAINT "blocked_word_categories_names_check" CHECK (
    jsonb_typeof("names") = 'object' AND "names" <> '{}'::jsonb AND pg_column_size("names") <= 4096),
  ADD CONSTRAINT "blocked_word_categories_actions_check" CHECK (
    "catalogue_action" IN ('refuse', 'hold', 'off')
    AND "reviews_action" IN ('refuse', 'hold', 'off')
    AND "assistant_action" IN ('refuse', 'hold', 'off')),
  ADD CONSTRAINT "blocked_word_categories_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "blocked_word_categories_updated_check" CHECK ("updated_at" >= "created_at"),
  ADD CONSTRAINT "blocked_word_categories_archived_check" CHECK (
    ("archived_at" IS NULL) = ("archived_by_account_id" IS NULL)
    AND ("archived_at" IS NULL OR "archived_at" >= "created_at"));

-- A category is archived, never deleted (its words and their history point at it).
CREATE TRIGGER "blocked_word_categories_no_delete" BEFORE DELETE ON "settings"."blocked_word_categories"
  FOR EACH ROW EXECUTE FUNCTION "settings"."reject_mutation"();
CREATE TRIGGER "blocked_word_categories_no_truncate" BEFORE TRUNCATE ON "settings"."blocked_word_categories"
  FOR EACH STATEMENT EXECUTE FUNCTION "settings"."reject_mutation"();

-- Phase 2 only reads and seeds categories; the admin page (phase 3) adds its UPDATE grant.
GRANT SELECT, INSERT ON TABLE "settings"."blocked_word_categories" TO "mondapac_app";

-- 2. The list version.
CREATE TABLE "settings"."blocked_word_lists" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "blocked_word_lists_pkey" PRIMARY KEY ("market_id")
);

ALTER TABLE "settings"."blocked_word_lists"
  ADD CONSTRAINT "blocked_word_lists_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "blocked_word_lists_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "blocked_word_lists_version_check" CHECK ("version" >= 1);

-- The version only grows: a stale writer cannot move it back.
CREATE FUNCTION "settings"."blocked_word_lists_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."version" <= OLD."version" OR NEW."id" <> OLD."id" THEN
    RAISE EXCEPTION 'settings.blocked_word_lists: the version only grows'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "blocked_word_lists_guard_update" BEFORE UPDATE ON "settings"."blocked_word_lists"
  FOR EACH ROW EXECUTE FUNCTION "settings"."blocked_word_lists_guard_update"();
CREATE TRIGGER "blocked_word_lists_no_delete" BEFORE DELETE ON "settings"."blocked_word_lists"
  FOR EACH ROW EXECUTE FUNCTION "settings"."reject_mutation"();
CREATE TRIGGER "blocked_word_lists_no_truncate" BEFORE TRUNCATE ON "settings"."blocked_word_lists"
  FOR EACH STATEMENT EXECUTE FUNCTION "settings"."reject_mutation"();

GRANT SELECT, INSERT, UPDATE ("version", "changed_at") ON TABLE "settings"."blocked_word_lists" TO "mondapac_app";

-- 3. One live list. The rename keeps the rows, the grants and the triggers; their names follow.
ALTER TABLE "settings"."reviews_blocked_words" RENAME TO "blocked_words";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "reviews_blocked_words_pkey" TO "blocked_words_pkey";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "reviews_blocked_words_market_id_check" TO "blocked_words_market_id_check";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "reviews_blocked_words_tenant_id_check" TO "blocked_words_tenant_id_check";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "reviews_blocked_words_language_check" TO "blocked_words_language_check";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "reviews_blocked_words_word_check" TO "blocked_words_word_check";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "reviews_blocked_words_removed_check" TO "blocked_words_removed_check";
ALTER INDEX "settings"."reviews_blocked_words_live_key" RENAME TO "blocked_words_live_key";
ALTER TRIGGER "reviews_blocked_words_guard_update" ON "settings"."blocked_words" RENAME TO "blocked_words_guard_update";
ALTER TRIGGER "reviews_blocked_words_no_delete" ON "settings"."blocked_words" RENAME TO "blocked_words_no_delete";
ALTER TRIGGER "reviews_blocked_words_no_truncate" ON "settings"."blocked_words" RENAME TO "blocked_words_no_truncate";
ALTER FUNCTION "settings"."reviews_blocked_words_guard_update"() RENAME TO "blocked_words_guard_update";

CREATE OR REPLACE FUNCTION "settings"."blocked_words_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."removed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'settings.blocked_words: a removed word stays removed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

-- The starter categories of every Market that has words today (the seed job adds them to the
-- others). Names and actions as the design's table (section 2-1); the same values as
-- STARTER_BLOCKED_WORD_CATEGORIES in apps/api/src/modules/settings/domain/blocked-words.ts.
INSERT INTO "settings"."blocked_word_categories"
  ("market_id", "tenant_id", "id", "code", "names", "catalogue_action", "reviews_action",
   "assistant_action", "version", "created_at", "created_by_account_id", "updated_at")
SELECT m."market_id", m."tenant_id", gen_random_uuid(), s."code", s."names"::jsonb,
       s."catalogue", s."reviews", s."assistant", 1, now(), NULL, now()
  FROM (SELECT DISTINCT "market_id", "tenant_id" FROM "settings"."blocked_words") AS m
 CROSS JOIN (VALUES
   ('profanity', '{"en":"Profanity","fa":"توهین و فحش","ar":"ألفاظ نابية"}', 'refuse', 'hold', 'refuse'),
   ('sexual', '{"en":"Sexual","fa":"جنسی","ar":"محتوى جنسي"}', 'refuse', 'hold', 'refuse'),
   ('hate', '{"en":"Hate and discrimination","fa":"نفرت‌پراکنی و تبعیض","ar":"كراهية وتمييز"}', 'refuse', 'hold', 'refuse'),
   ('political', '{"en":"Political","fa":"سیاسی","ar":"سياسي"}', 'refuse', 'hold', 'hold'),
   ('cultural-religious', '{"en":"Cultural and religious","fa":"فرهنگی و مذهبی","ar":"ثقافي وديني"}', 'hold', 'hold', 'off'),
   ('other', '{"en":"Other","fa":"سایر","ar":"أخرى"}', 'refuse', 'hold', 'refuse')
 ) AS s("code", "names", "catalogue", "reviews", "assistant");

ALTER TABLE "settings"."blocked_words"
  ADD COLUMN "category_id" UUID,
  ADD COLUMN "source" VARCHAR(8) NOT NULL DEFAULT 'admin',
  ADD COLUMN "note" TEXT;

-- Removed words too (their history keeps a category); the guard refuses any update of a removed
-- row, so it is off for this one statement.
ALTER TABLE "settings"."blocked_words" DISABLE TRIGGER "blocked_words_guard_update";
UPDATE "settings"."blocked_words" AS w
   SET "category_id" = c."id"
  FROM "settings"."blocked_word_categories" AS c
 WHERE c."market_id" = w."market_id" AND c."code" = 'profanity';
ALTER TABLE "settings"."blocked_words" ENABLE TRIGGER "blocked_words_guard_update";

ALTER TABLE "settings"."blocked_words"
  ALTER COLUMN "category_id" SET NOT NULL,
  ALTER COLUMN "source" DROP DEFAULT,
  ALTER COLUMN "added_by_account_id" DROP NOT NULL,
  ADD CONSTRAINT "blocked_words_source_check" CHECK (
    "source" IN ('base', 'admin') AND ("source" = 'admin') = ("added_by_account_id" IS NOT NULL)),
  ADD CONSTRAINT "blocked_words_note_check" CHECK (
    "note" IS NULL OR (char_length("note") BETWEEN 1 AND 500 AND "note" = btrim("note"))),
  ADD CONSTRAINT "blocked_words_category_fkey" FOREIGN KEY ("market_id", "category_id")
    REFERENCES "settings"."blocked_word_categories" ("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE INDEX "blocked_words_market_id_category_id_idx" ON "settings"."blocked_words" ("market_id", "category_id");

-- The list version of every Market that has words today.
INSERT INTO "settings"."blocked_word_lists" ("market_id", "tenant_id", "id", "version", "changed_at")
SELECT DISTINCT ON ("market_id") "market_id", "tenant_id", gen_random_uuid(), 1, now()
  FROM "settings"."blocked_words";

-- 4. The content keys, for every role that holds the reviews key of the same kind. The roles'
-- version moves so an editor open on an old copy of the role is refused as stale.
WITH granted AS (
  INSERT INTO "identity"."role_permissions" ("market_id", "tenant_id", "role_id", "permission_key")
  SELECT "market_id", "tenant_id", "role_id",
         CASE "permission_key" WHEN 'settings.reviews.view' THEN 'settings.content.view'
                               ELSE 'settings.content.manage' END
    FROM "identity"."role_permissions"
   WHERE "permission_key" IN ('settings.reviews.view', 'settings.reviews.manage')
  ON CONFLICT DO NOTHING
  RETURNING "market_id", "role_id"
)
UPDATE "identity"."roles" AS r
   SET "version" = r."version" + 1
 WHERE (r."market_id", r."id") IN (SELECT DISTINCT "market_id", "role_id" FROM granted);
