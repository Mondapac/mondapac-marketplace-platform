-- The owner's order as the basis of a live AI text and of a published language (ADR-0068 decision 5,
-- amended 30 Dec 2026). The starting languages come with the release and are loaded by the worker: no
-- account stands behind them, so the rows name the order (`config/language-seed/<MARKET>.json`) and
-- never a person who did nothing.
--
-- The CHECKs ask for an account or an order, not for exactly one of them: a node of the release before
-- writes the account alone and leaves the order that stands there. An account wins over an order.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- In the order in which the application writes them, so that a save under way is no deadlock.
LOCK TABLE "languages"."market_languages", "languages"."panel_languages",
  "languages"."market_language_history", "languages"."translations",
  "languages"."translation_revisions" IN ACCESS EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "languages"."market_languages"
  ADD COLUMN "added_by_order" VARCHAR(40),
  ADD COLUMN "updated_by_order" VARCHAR(40),
  ALTER COLUMN "added_by_account_id" DROP NOT NULL,
  ALTER COLUMN "updated_by_account_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "languages"."panel_languages"
  ADD COLUMN "added_by_order" VARCHAR(40),
  ADD COLUMN "updated_by_order" VARCHAR(40),
  ADD COLUMN "pages_seen_release_check" VARCHAR(40),
  ALTER COLUMN "added_by_account_id" DROP NOT NULL,
  ALTER COLUMN "updated_by_account_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "languages"."market_language_history"
  ADD COLUMN "changed_by_order" VARCHAR(40),
  ALTER COLUMN "changed_by_account_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "languages"."translations" ADD COLUMN "approved_by_order" VARCHAR(40);

-- AlterTable
ALTER TABLE "languages"."translation_revisions" ADD COLUMN "changed_by_order" VARCHAR(40);

-- Hand-written: the name of an order or of a check, and one of the two bases.
ALTER TABLE "languages"."market_languages"
  ADD CONSTRAINT "market_languages_order_check" CHECK (
    "added_by_order" ~ '^[a-z0-9][a-z0-9-]{2,39}$' AND "updated_by_order" ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  ADD CONSTRAINT "market_languages_by_check" CHECK (
    ("added_by_account_id" IS NOT NULL OR "added_by_order" IS NOT NULL)
    AND ("updated_by_account_id" IS NOT NULL OR "updated_by_order" IS NOT NULL));

ALTER TABLE "languages"."panel_languages"
  ADD CONSTRAINT "panel_languages_order_check" CHECK (
    "added_by_order" ~ '^[a-z0-9][a-z0-9-]{2,39}$' AND "updated_by_order" ~ '^[a-z0-9][a-z0-9-]{2,39}$'
    AND "pages_seen_release_check" ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  ADD CONSTRAINT "panel_languages_by_check" CHECK (
    ("added_by_account_id" IS NOT NULL OR "added_by_order" IS NOT NULL)
    AND ("updated_by_account_id" IS NOT NULL OR "updated_by_order" IS NOT NULL)),
  DROP CONSTRAINT "panel_languages_pages_seen_check",
  -- A time needs the person who looked, or the check of the release that did; a person needs a time. A
  -- published language has both. A check without a time (left by a node of the release before) says nothing.
  ADD CONSTRAINT "panel_languages_pages_seen_check" CHECK (
    ("pages_seen_at" IS NOT NULL OR "pages_seen_by_account_id" IS NULL)
    AND ("pages_seen_at" IS NULL OR "pages_seen_by_account_id" IS NOT NULL
      OR "pages_seen_release_check" IS NOT NULL)
    AND ("state" <> 'published' OR "pages_seen_at" IS NOT NULL));

ALTER TABLE "languages"."market_language_history"
  ADD CONSTRAINT "market_language_history_order_check" CHECK (
    "changed_by_order" ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  -- Insert-only, and an older node never writes an order: exactly one.
  ADD CONSTRAINT "market_language_history_by_check" CHECK (
    ("changed_by_account_id" IS NULL) <> ("changed_by_order" IS NULL));

ALTER TABLE "languages"."translations"
  ADD CONSTRAINT "translations_order_check" CHECK ("approved_by_order" ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  DROP CONSTRAINT "translations_reviewed_check",
  -- An order stands behind the texts of the release alone, which a model wrote; never behind a person's.
  ADD CONSTRAINT "translations_reviewed_check" CHECK (
    "status" <> 'reviewed' OR NOT "sensitive" OR "approved_by_account_id" IS NOT NULL
    OR ("author_kind" = 'ai' AND "approved_by_order" IS NOT NULL)),
  DROP CONSTRAINT "translations_ai_approved_check",
  ADD CONSTRAINT "translations_ai_approved_check" CHECK (
    "author_kind" <> 'ai'
    OR ("status" <> 'needs-approval'
      AND ("status" <> 'reviewed' OR "approved_by_account_id" IS NOT NULL OR "approved_by_order" IS NOT NULL)
      AND ("status" <> 'draft' OR "approved_by_account_id" IS NULL)));

ALTER TABLE "languages"."translation_revisions"
  ADD CONSTRAINT "translation_revisions_order_check" CHECK (
    "changed_by_order" ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  DROP CONSTRAINT "translation_revisions_changed_by_check",
  ADD CONSTRAINT "translation_revisions_changed_by_check" CHECK (
    ("changed_by_kind" = 'person' AND "changed_by_account_id" IS NOT NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL AND "changed_by_order" IS NULL
      AND "action" NOT IN ('rejudge', 'follow'))
    OR ("changed_by_kind" = 'ai' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NOT NULL AND "ai_run" IS NOT NULL AND "changed_by_order" IS NULL
      AND "action" = 'save' AND "status" = 'draft')
    OR ("changed_by_kind" = 'order' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL AND "changed_by_order" IS NOT NULL
      AND "action" = 'approve' AND "status" = 'reviewed')
    OR ("changed_by_kind" = 'system' AND "changed_by_account_id" IS NULL
      AND "ai_model" IS NULL AND "ai_run" IS NULL AND "changed_by_order" IS NULL
      AND (("action" = 'rejudge' AND "status" IN ('needs-approval', 'draft'))
        OR ("action" = 'follow' AND "status" IN ('reviewed', 'needs-approval', 'draft')))));

GRANT UPDATE ("updated_by_order") ON TABLE "languages"."market_languages" TO "mondapac_app";
GRANT UPDATE ("updated_by_order", "pages_seen_release_check")
  ON TABLE "languages"."panel_languages" TO "mondapac_app";
GRANT UPDATE ("approved_by_order") ON TABLE "languages"."translations" TO "mondapac_app";
