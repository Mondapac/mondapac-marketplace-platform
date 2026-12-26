-- Translations follow the edited English of a mail (email texts plan PR 1.3, ADR-0075). While an admin's
-- text is in force, `english` and `fingerprint` of its keys hold that text, and `code_english` and
-- `code_fingerprint` keep the code's own; a release then writes only those two. `mail_text_syncs`
-- remembers the last revision of each mail that was carried over, because its events come in any order.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "languages"."translation_keys"
  ADD COLUMN "edited" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "code_english" TEXT,
  ADD COLUMN "code_fingerprint" VARCHAR(12);

-- CreateTable
CREATE TABLE "languages"."mail_text_syncs" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "mail" VARCHAR(140) NOT NULL,
    "revision" INTEGER NOT NULL,
    "in_force" BOOLEAN NOT NULL,
    "synced_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mail_text_syncs_pkey" PRIMARY KEY ("market_id","mail")
);

-- Hand-written: value checks.
ALTER TABLE "languages"."translation_keys"
  -- Only a mail that is in the catalogue is edited; the end of an edit takes the code's columns with it.
  ADD CONSTRAINT "translation_keys_edited_check"
    CHECK (NOT "edited" OR ("kind" = 'email' AND "state" = 'active')),
  -- Both or neither. An edited key without them is one that the code does not have (an added paragraph).
  ADD CONSTRAINT "translation_keys_code_check" CHECK (
    ("code_english" IS NULL AND "code_fingerprint" IS NULL)
    OR ("edited" AND "code_english" IS NOT NULL AND "code_fingerprint" IS NOT NULL
      AND "code_fingerprint" ~ '^[0-9a-f]{12}$'
      AND char_length("code_english") BETWEEN 1 AND 20000));

ALTER TABLE "languages"."mail_text_syncs"
  ADD CONSTRAINT "mail_text_syncs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "mail_text_syncs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "mail_text_syncs_mail_check" CHECK ("mail" ~ '^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$'),
  ADD CONSTRAINT "mail_text_syncs_revision_check" CHECK ("revision" >= 1);

-- `follow`: a small fix of the English moved a live text to the new fingerprint; no person wrote it. It never
-- makes a text live that was not.
ALTER TABLE "languages"."translation_revisions"
  DROP CONSTRAINT "translation_revisions_action_check",
  ADD CONSTRAINT "translation_revisions_action_check"
    CHECK ("action" IN ('save', 'approve', 'rejudge', 'follow')),
  DROP CONSTRAINT "translation_revisions_changed_by_check",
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

GRANT UPDATE ("edited", "code_english", "code_fingerprint")
  ON TABLE "languages"."translation_keys" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("revision", "in_force", "synced_at")
  ON TABLE "languages"."mail_text_syncs" TO "mondapac_app";
