-- The flag "Needs human review" on a translation (ADR-0068 decision 5, owner decision of 30 Dec 2026): AI
-- drafts are written for every text, and the ones a specialist human translator still has to look at carry
-- the flag. It stops nothing: an approval keeps it, and a person's edit or "Mark as reviewed" ends it.
--
-- A node of the release before does not know the column: it writes FALSE for a new row (the default) and
-- leaves the flag of an old one. Import no AI drafts before every API node runs this release.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "languages"."translations"
  ADD COLUMN "needs_human_review" BOOLEAN NOT NULL DEFAULT false;

-- The AI texts that are there already: the rule of `needsHumanReview` (packages/translation-kit) as far as
-- a statement can say it. The keys that only people translated until now have no AI text. The first approval
-- of a consent, cookies or review text makes the approver its author (two people stand behind it): there the
-- words are still the AI's when the history has the same text from it.
UPDATE "languages"."translations" AS t
SET "needs_human_review" = TRUE
WHERE (t."author_kind" = 'ai'
    AND (t."ai_doubts" && ARRAY['claim', 'new-claim', 'certificate-name', 'meaning']::TEXT[]
      OR t."key" LIKE 'consent.%' OR t."key" LIKE 'cookies.%' OR t."key" LIKE 'review-policy.%'
      OR t."key" LIKE 'product.food.%' OR t."key" LIKE 'account.food.%'))
  OR ((t."key" LIKE 'consent.%' OR t."key" LIKE 'cookies.%' OR t."key" LIKE 'review-policy.%')
    AND EXISTS (
      SELECT 1 FROM "languages"."translation_revisions" AS r
      WHERE r."market_id" = t."market_id" AND r."translation_id" = t."id"
        AND r."changed_by_kind" = 'ai' AND r."text" = t."text"));

-- Hand-written (Prisma knows no partial index): the count per language, and the translator's file of the
-- flagged texts. Few rows have the flag, and none once the last review is done.
CREATE INDEX "translations_needs_human_review_idx"
  ON "languages"."translations" ("market_id", "language", "key")
  WHERE "needs_human_review";

GRANT UPDATE ("needs_human_review") ON TABLE "languages"."translations" TO "mondapac_app";
