-- Business activities v2, phase 5: the review checklist of an activity (ADR-0040 decision 4). A
-- reviewer ticks every item when approving a seller, or a seller's first product, in the activity.
-- Adds catalog.business_activities.review_checklist (an array of { id, text }, `[]` for every
-- existing activity) and the same snapshot on catalog.business_activity_revisions (null on the
-- revisions written before: read as none). Adding a column with a constant default rewrites no row.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "catalog"."business_activities" ADD COLUMN "review_checklist" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "catalog"."business_activity_revisions" ADD COLUMN "review_checklist" JSONB;

-- Hand-written: CHECKs. At most 10 items of up to 120 characters: the size bound (10 items of
-- 120 characters of up to 4 bytes, plus ids and punctuation) keeps a stray write small.
ALTER TABLE "catalog"."business_activities"
  ADD CONSTRAINT "business_activities_review_checklist_check" CHECK (
    jsonb_typeof("review_checklist") = 'array'
    AND jsonb_array_length("review_checklist") <= 10
    AND octet_length("review_checklist"::text) <= 8192);

ALTER TABLE "catalog"."business_activity_revisions"
  ADD CONSTRAINT "business_activity_revisions_review_checklist_check" CHECK (
    "review_checklist" IS NULL OR (
      jsonb_typeof("review_checklist") = 'array'
      AND jsonb_array_length("review_checklist") <= 10
      AND octet_length("review_checklist"::text) <= 8192));

-- Grants (database-designer): an edit replaces the checklist, so the application may update the
-- new column. The revisions stay insert-only (their table grant covers the new column).
GRANT UPDATE ("review_checklist") ON TABLE "catalog"."business_activities" TO "mondapac_app";
