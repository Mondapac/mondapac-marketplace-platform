-- Stored translations are judged again with the claim words of a release (translation plan PR 0.7,
-- ADR-0068 decision 1). `claims_release` says which release did that last: the publish gate waits for
-- the running one. `older_saves` counts the texts that a node of an older release saved, so that a run
-- under way does not miss one. The history gets a row that no person wrote: action `rejudge`, by `system`.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "languages"."translation_release"
  ADD COLUMN "claims_release" BIGINT,
  ADD COLUMN "older_saves" INTEGER NOT NULL DEFAULT 0;

-- Hand-written: only the release that is recorded can have judged the texts.
ALTER TABLE "languages"."translation_release"
  ADD CONSTRAINT "translation_release_claims_release_check"
    CHECK ("claims_release" >= 0 AND "claims_release" <= "release");

ALTER TABLE "languages"."translation_revisions"
  DROP CONSTRAINT "translation_revisions_action_check",
  ADD CONSTRAINT "translation_revisions_action_check" CHECK ("action" IN ('save', 'approve', 'rejudge')),
  DROP CONSTRAINT "translation_revisions_changed_by_check",
  ADD CONSTRAINT "translation_revisions_changed_by_check" CHECK (
    ("changed_by_kind" = 'person' AND "changed_by_account_id" IS NOT NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL AND "action" <> 'rejudge')
    OR ("changed_by_kind" = 'ai' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NOT NULL AND "ai_run" IS NOT NULL
      AND "action" = 'save' AND "status" = 'draft')
    -- A release never makes a text live: it only takes one back.
    OR ("changed_by_kind" = 'system' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL
      AND "action" = 'rejudge' AND "status" IN ('needs-approval', 'draft')));

GRANT UPDATE ("claims_release", "older_saves") ON TABLE "languages"."translation_release" TO "mondapac_app";
