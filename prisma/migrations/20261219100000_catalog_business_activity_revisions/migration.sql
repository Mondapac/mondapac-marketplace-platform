-- Business activities v2, phase 2: the history of an activity's definition. Creates
-- catalog.business_activity_revisions, insert-only: every create, edit, activation, deactivation
-- and delete appends the whole definition after the change. No foreign key to the activity, so the
-- history outlives a deleted (unused) activity. Each existing activity gets a `baseline` revision 1
-- with its current definition (no author): its earlier edits left no trace.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."business_activity_revisions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "activity_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "description" TEXT,
    "names" JSONB NOT NULL,
    "category_ids" UUID[],
    "reason" TEXT,
    "author_account_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_activity_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex: the History card reads one activity newest first.
CREATE UNIQUE INDEX "business_activity_revisions_market_id_activity_id_revision__key" ON "catalog"."business_activity_revisions"("market_id", "activity_id", "revision_no");

-- CreateIndex
CREATE UNIQUE INDEX "business_activity_revisions_market_id_id_key" ON "catalog"."business_activity_revisions"("market_id", "id");

-- Hand-written: CHECKs. The bounds mirror the activity tables (code 40, description 300, at most
-- 100 linked categories); the reason mirrors the sellers' change log (300).
ALTER TABLE "catalog"."business_activity_revisions"
  ADD CONSTRAINT "business_activity_revisions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "business_activity_revisions_revision_no_check" CHECK ("revision_no" >= 1),
  ADD CONSTRAINT "business_activity_revisions_action_check" CHECK (
    "action" IN ('baseline', 'created', 'edited', 'activated', 'deactivated', 'deleted')),
  ADD CONSTRAINT "business_activity_revisions_code_check" CHECK (
    "code" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("code") <= 40),
  ADD CONSTRAINT "business_activity_revisions_status_check" CHECK ("status" IN ('active', 'inactive')),
  ADD CONSTRAINT "business_activity_revisions_description_check" CHECK (
    "description" IS NULL OR length("description") BETWEEN 1 AND 300),
  ADD CONSTRAINT "business_activity_revisions_names_check" CHECK (
    jsonb_typeof("names") = 'object' AND octet_length("names"::text) <= 16384),
  ADD CONSTRAINT "business_activity_revisions_category_ids_check" CHECK (
    "category_ids" IS NOT NULL AND cardinality("category_ids") <= 100),
  ADD CONSTRAINT "business_activity_revisions_reason_check" CHECK (
    "reason" IS NULL OR length("reason") BETWEEN 1 AND 300),
  ADD CONSTRAINT "business_activity_revisions_author_check" CHECK (
    ("action" = 'baseline') = ("author_account_id" IS NULL));

-- Backfill: one baseline per existing activity, at its last change.
INSERT INTO "catalog"."business_activity_revisions"
  ("id", "market_id", "tenant_id", "activity_id", "revision_no", "action", "code", "status",
   "description", "names", "category_ids", "reason", "author_account_id", "created_at")
SELECT
  gen_random_uuid(), a."market_id", a."tenant_id", a."id", 1, 'baseline', a."code", a."status",
  a."description",
  COALESCE((SELECT jsonb_object_agg(n."locale", n."name" ORDER BY n."locale")
              FROM "catalog"."business_activity_names" n
             WHERE n."market_id" = a."market_id" AND n."activity_id" = a."id"), '{}'::jsonb),
  COALESCE((SELECT array_agg(c."category_id" ORDER BY c."category_id")
              FROM "catalog"."business_activity_categories" c
             WHERE c."market_id" = a."market_id" AND c."activity_id" = a."id"), '{}'::uuid[]),
  NULL, NULL, a."updated_at"
FROM "catalog"."business_activities" a;

-- Grants (database-designer): inserted and read, never updated or deleted by the application.
GRANT SELECT, INSERT ON TABLE "catalog"."business_activity_revisions" TO "mondapac_app";
