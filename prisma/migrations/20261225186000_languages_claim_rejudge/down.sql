-- Reverses 20261225186000_languages_claim_rejudge. Refuses once a release took a text back (the CHECKs
-- find its row in the history, which nothing deletes). A rollback of the release alone needs no down:
-- see "Claim words judged again" in docs/modules/languages/notes.md.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "languages"."translation_revisions"
  DROP CONSTRAINT "translation_revisions_changed_by_check",
  ADD CONSTRAINT "translation_revisions_changed_by_check" CHECK (
    ("changed_by_kind" = 'person' AND "changed_by_account_id" IS NOT NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL)
    OR ("changed_by_kind" = 'ai' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NOT NULL AND "ai_run" IS NOT NULL
      AND "action" = 'save' AND "status" = 'draft')),
  DROP CONSTRAINT "translation_revisions_action_check",
  ADD CONSTRAINT "translation_revisions_action_check" CHECK ("action" IN ('save', 'approve'));

ALTER TABLE "languages"."translation_release"
  DROP CONSTRAINT "translation_release_claims_release_check",
  DROP COLUMN "older_saves",
  DROP COLUMN "claims_release";
