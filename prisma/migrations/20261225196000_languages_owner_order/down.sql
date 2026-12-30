-- Reverses 20261225196000_languages_owner_order. Refuses once the starting languages were loaded
-- (SET NOT NULL and the old CHECKs find rows without an account), so a rollback never puts a person's name
-- on what the owner ordered. A rollback of the release alone needs no down: the release before reads and
-- writes these rows, see "Starting languages" in docs/modules/languages/notes.md.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

LOCK TABLE "languages"."market_languages", "languages"."panel_languages",
  "languages"."market_language_history", "languages"."translations",
  "languages"."translation_revisions" IN ACCESS EXCLUSIVE MODE;

ALTER TABLE "languages"."translation_revisions"
  DROP CONSTRAINT "translation_revisions_changed_by_check",
  DROP CONSTRAINT "translation_revisions_order_check",
  DROP COLUMN "changed_by_order",
  ADD CONSTRAINT "translation_revisions_changed_by_check" CHECK (
    ("changed_by_kind" = 'person' AND "changed_by_account_id" IS NOT NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL AND "action" NOT IN ('rejudge', 'follow'))
    OR ("changed_by_kind" = 'ai' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NOT NULL AND "ai_run" IS NOT NULL
      AND "action" = 'save' AND "status" = 'draft')
    OR ("changed_by_kind" = 'system' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL
      AND (("action" = 'rejudge' AND "status" IN ('needs-approval', 'draft'))
        OR ("action" = 'follow' AND "status" IN ('reviewed', 'needs-approval', 'draft')))));

ALTER TABLE "languages"."translations"
  DROP CONSTRAINT "translations_ai_approved_check",
  DROP CONSTRAINT "translations_reviewed_check",
  DROP CONSTRAINT "translations_order_check",
  DROP COLUMN "approved_by_order",
  ADD CONSTRAINT "translations_reviewed_check" CHECK (
    "status" <> 'reviewed' OR NOT "sensitive" OR "approved_by_account_id" IS NOT NULL),
  ADD CONSTRAINT "translations_ai_approved_check" CHECK (
    "author_kind" <> 'ai'
    OR ("status" <> 'needs-approval'
      AND ("status" <> 'reviewed' OR "approved_by_account_id" IS NOT NULL)
      AND ("status" <> 'draft' OR "approved_by_account_id" IS NULL)));

ALTER TABLE "languages"."market_language_history"
  DROP CONSTRAINT "market_language_history_by_check",
  DROP CONSTRAINT "market_language_history_order_check",
  DROP COLUMN "changed_by_order",
  ALTER COLUMN "changed_by_account_id" SET NOT NULL;

ALTER TABLE "languages"."panel_languages"
  DROP CONSTRAINT "panel_languages_pages_seen_check",
  DROP CONSTRAINT "panel_languages_by_check",
  DROP CONSTRAINT "panel_languages_order_check",
  DROP COLUMN "pages_seen_release_check",
  DROP COLUMN "updated_by_order",
  DROP COLUMN "added_by_order",
  ALTER COLUMN "updated_by_account_id" SET NOT NULL,
  ALTER COLUMN "added_by_account_id" SET NOT NULL,
  ADD CONSTRAINT "panel_languages_pages_seen_check" CHECK (
    ("pages_seen_at" IS NULL) = ("pages_seen_by_account_id" IS NULL)
    AND ("state" <> 'published' OR "pages_seen_at" IS NOT NULL));

ALTER TABLE "languages"."market_languages"
  DROP CONSTRAINT "market_languages_by_check",
  DROP CONSTRAINT "market_languages_order_check",
  DROP COLUMN "updated_by_order",
  DROP COLUMN "added_by_order",
  ALTER COLUMN "updated_by_account_id" SET NOT NULL,
  ALTER COLUMN "added_by_account_id" SET NOT NULL;
