-- AI drafts in the translation store (translation plan PR 2.1, ADR-0068 decision 5): a text has an
-- author kind, `person` or `ai`. An AI draft names its model and its run and no account, and reaches
-- readers only with an approver. Every row so far is a person's, which the default says.
--
-- Import no AI drafts before every API node runs this release: a node of the release before would
-- answer an error for them (it writes an author without the kind, and the CHECK refuses that).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "languages"."translations"
  ADD COLUMN "author_kind" VARCHAR(8) NOT NULL DEFAULT 'person',
  ADD COLUMN "ai_model" VARCHAR(64),
  ADD COLUMN "ai_run" VARCHAR(64),
  ADD COLUMN "ai_doubts" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "ai_note" VARCHAR(500),
  ALTER COLUMN "author_account_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "languages"."translation_revisions"
  ADD COLUMN "changed_by_kind" VARCHAR(8) NOT NULL DEFAULT 'person',
  ADD COLUMN "ai_model" VARCHAR(64),
  ADD COLUMN "ai_run" VARCHAR(64),
  ALTER COLUMN "changed_by_account_id" DROP NOT NULL;

-- Hand-written: each kind has exactly its own columns, and AI is never the last word.
ALTER TABLE "languages"."translations"
  ADD CONSTRAINT "translations_author_check" CHECK (
    ("author_kind" = 'person' AND "author_account_id" IS NOT NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL AND "ai_doubts" = ARRAY[]::TEXT[] AND "ai_note" IS NULL)
    OR ("author_kind" = 'ai' AND "author_account_id" IS NULL
      AND "ai_model" IS NOT NULL AND "ai_run" IS NOT NULL)),
  ADD CONSTRAINT "translations_ai_source_check" CHECK (
    "ai_model" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$' AND "ai_run" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$'),
  -- `not-compared`, `new-claim`: codes of the translation kit, at most a few per text.
  ADD CONSTRAINT "translations_ai_doubts_check" CHECK (
    cardinality("ai_doubts") <= 20 AND array_position("ai_doubts", NULL) IS NULL
    AND (cardinality("ai_doubts") = 0
      OR array_to_string("ai_doubts", ',') ~ '^[a-z][a-z-]{0,39}(,[a-z][a-z-]{0,39})*$')),
  -- An AI draft waits as a draft for its one approver, and is live only once a person approved it.
  ADD CONSTRAINT "translations_ai_approved_check" CHECK (
    "author_kind" <> 'ai'
    OR ("status" <> 'needs-approval'
      AND ("status" <> 'reviewed' OR "approved_by_account_id" IS NOT NULL)
      AND ("status" <> 'draft' OR "approved_by_account_id" IS NULL)));

ALTER TABLE "languages"."translation_revisions"
  ADD CONSTRAINT "translation_revisions_changed_by_check" CHECK (
    ("changed_by_kind" = 'person' AND "changed_by_account_id" IS NOT NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL)
    OR ("changed_by_kind" = 'ai' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NOT NULL AND "ai_run" IS NOT NULL
      AND "action" = 'save' AND "status" = 'draft')),
  ADD CONSTRAINT "translation_revisions_ai_source_check" CHECK (
    "ai_model" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$' AND "ai_run" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$');

-- The texts about consent, cookies and how reviews are checked need two people from this release on
-- (`TWO_PEOPLE_KEY_PREFIXES`). One that a single person made live waits for a second one again: English
-- is shown meanwhile. The version of the site's catalogue moves, so that readers load it again.
WITH "waiting" AS (
  UPDATE "languages"."translations"
  SET "status" = 'needs-approval', "sensitive" = TRUE, "version" = "version" + 1, "updated_at" = now()
  WHERE "status" = 'reviewed' AND "approved_by_account_id" IS NULL
    AND ("key" LIKE 'consent.%' OR "key" LIKE 'cookies.%' OR "key" LIKE 'review-policy.%')
  RETURNING "market_id", "language"
)
UPDATE "languages"."catalogue_versions" AS c
SET "version" = c."version" + 1, "bumped_at" = now(), "pending" = FALSE
FROM (SELECT DISTINCT "market_id", "language" FROM "waiting") AS w
WHERE c."market_id" = w."market_id" AND c."language" = w."language";

-- Grants: a person who edits an AI draft becomes its author, and a new draft replaces an old one.
GRANT UPDATE ("author_kind", "ai_model", "ai_run", "ai_doubts", "ai_note")
  ON TABLE "languages"."translations" TO "mondapac_app";
