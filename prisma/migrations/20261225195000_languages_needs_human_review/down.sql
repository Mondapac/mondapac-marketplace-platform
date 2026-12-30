-- Reverses 20261225195000_languages_needs_human_review. The flags are lost; no text changes. A rollback of
-- the release alone needs no down.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP INDEX "languages"."translations_needs_human_review_idx";
ALTER TABLE "languages"."translations" DROP COLUMN "needs_human_review";
