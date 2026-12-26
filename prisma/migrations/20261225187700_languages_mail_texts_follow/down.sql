-- Reverses 20261225187700_languages_mail_texts_follow. Refuses while a mail is edited (a key would keep
-- the admin's words as if they were the code's: return every email to its default first) and once a small
-- fix moved a text (the CHECKs find its row in the history, which nothing deletes). A rollback of the
-- release alone needs no down.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

LOCK TABLE "languages"."translation_keys" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "languages"."translation_keys" WHERE "edited") THEN
    RAISE EXCEPTION 'languages.translation_keys: a mail is edited; return every email to its default first';
  END IF;
END
$$;

ALTER TABLE "languages"."translation_revisions"
  DROP CONSTRAINT "translation_revisions_changed_by_check",
  ADD CONSTRAINT "translation_revisions_changed_by_check" CHECK (
    ("changed_by_kind" = 'person' AND "changed_by_account_id" IS NOT NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL AND "action" <> 'rejudge')
    OR ("changed_by_kind" = 'ai' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NOT NULL AND "ai_run" IS NOT NULL
      AND "action" = 'save' AND "status" = 'draft')
    OR ("changed_by_kind" = 'system' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL
      AND "action" = 'rejudge' AND "status" IN ('needs-approval', 'draft'))),
  DROP CONSTRAINT "translation_revisions_action_check",
  ADD CONSTRAINT "translation_revisions_action_check" CHECK ("action" IN ('save', 'approve', 'rejudge'));

DROP TABLE "languages"."mail_text_syncs";

ALTER TABLE "languages"."translation_keys"
  DROP CONSTRAINT "translation_keys_code_check",
  DROP CONSTRAINT "translation_keys_edited_check",
  DROP COLUMN "code_fingerprint",
  DROP COLUMN "code_english",
  DROP COLUMN "edited";
