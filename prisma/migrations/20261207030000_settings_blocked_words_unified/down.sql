-- Reverses 20261207030000_settings_blocked_words_unified. Refused while the list holds what the old
-- table cannot: a note, or an admin's word outside the starter category Profanity, is never dropped.
-- The starter (`base`) words are deleted: they come from the Market file and the seed job adds them
-- again after a later up.
SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM "settings"."blocked_words" AS w
      JOIN "settings"."blocked_word_categories" AS c
        ON c."market_id" = w."market_id" AND c."id" = w."category_id"
     WHERE w."source" = 'admin' AND (w."note" IS NOT NULL OR c."code" IS DISTINCT FROM 'profanity')
  ) THEN
    RAISE EXCEPTION 'settings.blocked_words holds notes or categorised words; the down migration would lose them';
  END IF;
END $$;

-- 4. The content keys.
WITH taken AS (
  DELETE FROM "identity"."role_permissions"
   WHERE "permission_key" IN ('settings.content.view', 'settings.content.manage')
  RETURNING "market_id", "role_id"
)
UPDATE "identity"."roles" AS r
   SET "version" = r."version" + 1
 WHERE (r."market_id", r."id") IN (SELECT DISTINCT "market_id", "role_id" FROM taken);

-- 3. Back to the reviews table.
ALTER TABLE "settings"."blocked_words" DISABLE TRIGGER "blocked_words_no_delete";
DELETE FROM "settings"."blocked_words" WHERE "source" = 'base';
ALTER TABLE "settings"."blocked_words" ENABLE TRIGGER "blocked_words_no_delete";

DROP INDEX "settings"."blocked_words_market_id_category_id_idx";
ALTER TABLE "settings"."blocked_words"
  DROP CONSTRAINT "blocked_words_category_fkey",
  DROP CONSTRAINT "blocked_words_note_check",
  DROP CONSTRAINT "blocked_words_source_check",
  DROP COLUMN "note",
  DROP COLUMN "source",
  DROP COLUMN "category_id",
  ALTER COLUMN "added_by_account_id" SET NOT NULL;

CREATE OR REPLACE FUNCTION "settings"."blocked_words_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."removed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'settings.reviews_blocked_words: a removed word stays removed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

ALTER FUNCTION "settings"."blocked_words_guard_update"() RENAME TO "reviews_blocked_words_guard_update";
ALTER TRIGGER "blocked_words_no_truncate" ON "settings"."blocked_words" RENAME TO "reviews_blocked_words_no_truncate";
ALTER TRIGGER "blocked_words_no_delete" ON "settings"."blocked_words" RENAME TO "reviews_blocked_words_no_delete";
ALTER TRIGGER "blocked_words_guard_update" ON "settings"."blocked_words" RENAME TO "reviews_blocked_words_guard_update";
ALTER INDEX "settings"."blocked_words_live_key" RENAME TO "reviews_blocked_words_live_key";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "blocked_words_removed_check" TO "reviews_blocked_words_removed_check";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "blocked_words_word_check" TO "reviews_blocked_words_word_check";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "blocked_words_language_check" TO "reviews_blocked_words_language_check";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "blocked_words_tenant_id_check" TO "reviews_blocked_words_tenant_id_check";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "blocked_words_market_id_check" TO "reviews_blocked_words_market_id_check";
ALTER TABLE "settings"."blocked_words" RENAME CONSTRAINT "blocked_words_pkey" TO "reviews_blocked_words_pkey";
ALTER TABLE "settings"."blocked_words" RENAME TO "reviews_blocked_words";

-- 2. The list version.
REVOKE ALL ON TABLE "settings"."blocked_word_lists" FROM "mondapac_app";
DROP TABLE "settings"."blocked_word_lists";
DROP FUNCTION "settings"."blocked_word_lists_guard_update"();

-- 1. Categories.
REVOKE ALL ON TABLE "settings"."blocked_word_categories" FROM "mondapac_app";
DROP TABLE "settings"."blocked_word_categories";
