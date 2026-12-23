-- Page schedules (page editor design v5 section 8, build PR 4.1): one row per scheduled publish of
-- a page, with an optional automatic return. The draft is frozen into the row when scheduled, so
-- later edits never reach it. The worker publishes it at publish_at and, at revert_at, puts the
-- version live before back up as a new version unless someone published in between. One active
-- (scheduled or live) row per page. page_versions is not changed. Rows are never deleted by the API.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."page_schedules" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "page_id" UUID NOT NULL,
    "state" TEXT NOT NULL,
    "source_version_id" UUID NOT NULL,
    "source_version_no" INTEGER NOT NULL,
    "source_updated_at" TIMESTAMPTZ(6) NOT NULL,
    "placements" JSONB NOT NULL,
    "layout" JSONB,
    "layout_revision" INTEGER NOT NULL,
    "settings" JSONB,
    "showcases" JSONB NOT NULL,
    "publish_at" TIMESTAMPTZ(6) NOT NULL,
    "revert_at" TIMESTAMPTZ(6),
    "time_zone" TEXT NOT NULL,
    "published_version_id" UUID,
    "previous_version_id" UUID,
    "previous_settings" JSONB,
    "outcome" TEXT,
    "outcome_code" TEXT,
    "ran_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "page_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "page_schedules_market_id_page_id_created_at_idx" ON "storefront"."page_schedules"("market_id", "page_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "page_schedules_market_id_page_id_source_version_id_idx" ON "storefront"."page_schedules"("market_id", "page_id", "source_version_id");

-- CreateIndex
CREATE INDEX "page_schedules_market_id_page_id_published_version_id_idx" ON "storefront"."page_schedules"("market_id", "page_id", "published_version_id");

-- CreateIndex
CREATE INDEX "page_schedules_market_id_page_id_previous_version_id_idx" ON "storefront"."page_schedules"("market_id", "page_id", "previous_version_id");

-- AddForeignKey
ALTER TABLE "storefront"."page_schedules" ADD CONSTRAINT "page_schedules_market_id_page_id_fkey" FOREIGN KEY ("market_id", "page_id") REFERENCES "storefront"."pages"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."page_schedules" ADD CONSTRAINT "page_schedules_market_id_page_id_source_version_id_fkey" FOREIGN KEY ("market_id", "page_id", "source_version_id") REFERENCES "storefront"."page_versions"("market_id", "page_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."page_schedules" ADD CONSTRAINT "page_schedules_market_id_page_id_published_version_id_fkey" FOREIGN KEY ("market_id", "page_id", "published_version_id") REFERENCES "storefront"."page_versions"("market_id", "page_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."page_schedules" ADD CONSTRAINT "page_schedules_market_id_page_id_previous_version_id_fkey" FOREIGN KEY ("market_id", "page_id", "previous_version_id") REFERENCES "storefront"."page_versions"("market_id", "page_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- CreateIndex (hand-written): one active schedule per page (design v5 section 8). A second
-- schedule while one waits, or while its return is pending, fails here even if two admins race.
CREATE UNIQUE INDEX "page_schedules_one_active_key" ON "storefront"."page_schedules" ("market_id", "page_id") WHERE "state" IN ('scheduled', 'live');

-- CreateIndex (hand-written): the worker's two reads, each a small partial index: what is due to
-- publish, and what is due to return.
CREATE INDEX "page_schedules_due_publish_idx" ON "storefront"."page_schedules" ("market_id", "publish_at") WHERE "state" = 'scheduled';
CREATE INDEX "page_schedules_due_return_idx" ON "storefront"."page_schedules" ("market_id", "revert_at") WHERE "state" = 'live';

-- Hand-written: scope and value checks.
ALTER TABLE "storefront"."page_schedules"
  ADD CONSTRAINT "page_schedules_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "page_schedules_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "page_schedules_state_check" CHECK ("state" IN ('scheduled', 'live', 'done', 'cancelled', 'failed')),
  ADD CONSTRAINT "page_schedules_source_version_no_check" CHECK ("source_version_no" >= 1),
  ADD CONSTRAINT "page_schedules_layout_revision_check" CHECK ("layout_revision" >= 1),
  ADD CONSTRAINT "page_schedules_placements_check" CHECK (jsonb_typeof("placements") = 'object'),
  -- The same 64 KB bound the application keeps on a version's layout (PR 2.1).
  ADD CONSTRAINT "page_schedules_layout_check" CHECK ("layout" IS NULL OR (jsonb_typeof("layout") = 'object' AND octet_length("layout"::text) <= 65536)),
  ADD CONSTRAINT "page_schedules_settings_check" CHECK ("settings" IS NULL OR jsonb_typeof("settings") = 'object'),
  ADD CONSTRAINT "page_schedules_previous_settings_check" CHECK ("previous_settings" IS NULL OR jsonb_typeof("previous_settings") = 'object'),
  -- At most 8 showcases on a page (design v5 section 6).
  ADD CONSTRAINT "page_schedules_showcases_check" CHECK (jsonb_typeof("showcases") = 'array' AND jsonb_array_length("showcases") <= 8),
  ADD CONSTRAINT "page_schedules_revert_at_check" CHECK ("revert_at" IS NULL OR "revert_at" > "publish_at"),
  ADD CONSTRAINT "page_schedules_time_zone_check" CHECK (char_length("time_zone") BETWEEN 1 AND 64),
  ADD CONSTRAINT "page_schedules_outcome_check" CHECK ("outcome" IS NULL OR "outcome" IN ('published', 'reverted', 'revert-skipped', 'return-time-passed', 'refused')),
  ADD CONSTRAINT "page_schedules_outcome_code_check" CHECK ("outcome_code" IS NULL OR ("outcome" = 'refused' AND "outcome_code" ~ '^[a-z][a-z0-9.-]{0,79}$')),
  -- A waiting schedule has run nothing; a live one has published and waits for its return; a
  -- finished one says how it ended (a cancelled one may have published first).
  ADD CONSTRAINT "page_schedules_state_fields_check" CHECK (
    ("state" = 'scheduled' AND "published_version_id" IS NULL AND "outcome" IS NULL AND "ran_at" IS NULL AND "finished_at" IS NULL)
    OR ("state" = 'live' AND "published_version_id" IS NOT NULL AND "revert_at" IS NOT NULL AND "outcome" IS NULL AND "ran_at" IS NOT NULL AND "finished_at" IS NULL)
    OR ("state" IN ('done', 'failed') AND "outcome" IS NOT NULL AND "finished_at" IS NOT NULL)
    OR ("state" = 'cancelled' AND "outcome" IS NULL AND "finished_at" IS NOT NULL));

-- Grants. A schedule is inserted, then only its progress changes; its frozen content and times
-- never do. Nothing is deleted.
GRANT SELECT, INSERT, UPDATE ("state", "published_version_id", "previous_version_id", "previous_settings", "outcome", "outcome_code", "ran_at", "finished_at", "updated_at", "updated_by") ON TABLE "storefront"."page_schedules" TO "mondapac_app";
