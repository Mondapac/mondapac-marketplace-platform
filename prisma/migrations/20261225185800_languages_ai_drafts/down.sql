-- Reverses 20261225185800_languages_ai_drafts. Refuses once an AI draft was ever imported (SET NOT NULL
-- finds its empty account in the history, which nothing deletes), so a rollback cannot turn an AI text
-- into a person's. A rollback of the release alone needs no down: see "AI drafts" in
-- docs/modules/languages/notes.md. The texts that wait for a second person again stay so.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- In the order in which the application writes them, so that a save under way is no deadlock.
LOCK TABLE "languages"."translations", "languages"."translation_revisions" IN ACCESS EXCLUSIVE MODE;

ALTER TABLE "languages"."translation_revisions"
  ALTER COLUMN "changed_by_account_id" SET NOT NULL,
  DROP CONSTRAINT "translation_revisions_ai_source_check",
  DROP CONSTRAINT "translation_revisions_changed_by_check",
  DROP COLUMN "ai_run",
  DROP COLUMN "ai_model",
  DROP COLUMN "changed_by_kind";

ALTER TABLE "languages"."translations"
  ALTER COLUMN "author_account_id" SET NOT NULL,
  DROP CONSTRAINT "translations_ai_approved_check",
  DROP CONSTRAINT "translations_ai_doubts_check",
  DROP CONSTRAINT "translations_ai_source_check",
  DROP CONSTRAINT "translations_author_check",
  DROP COLUMN "ai_note",
  DROP COLUMN "ai_doubts",
  DROP COLUMN "ai_run",
  DROP COLUMN "ai_model",
  DROP COLUMN "author_kind";
