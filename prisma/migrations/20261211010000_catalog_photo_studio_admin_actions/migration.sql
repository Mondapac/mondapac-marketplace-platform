SET lock_timeout = '5s';
-- Catalog: photo studio phase 3c, PR 2: the admin's photo actions in the product version review.
--
-- 1. Re-process one photo. An admin re-processes one
-- photo at the Market's current settings. The request is a new job of the photo that names the
-- admin account that asked: like a seller's Remove background (20261210100000) it is extra work
-- for the upload's key, so that unique index leaves it out too, and a second partial unique index
-- lets a photo have at most one open (queued or running) admin re-process at a time. A job is never
-- both kinds of request (CHECK). The worker treats it as Re-process all does: no seller quota.

-- AlterTable
ALTER TABLE "catalog"."photo_studio_jobs" ADD COLUMN "reprocess_requested_by" UUID;

ALTER TABLE "catalog"."photo_studio_jobs"
  ADD CONSTRAINT "photo_studio_jobs_one_request_kind_check"
  CHECK ("cutout_requested_by" IS NULL OR "reprocess_requested_by" IS NULL);

-- The upload's jobs stay idempotent by (photo, settings version, engine version).
DROP INDEX "catalog"."photo_studio_jobs_work_key";
CREATE UNIQUE INDEX "photo_studio_jobs_work_key" ON "catalog"."photo_studio_jobs"("market_id", "image_id", "settings_version", "engine_version") WHERE "cutout_requested_by" IS NULL AND "reprocess_requested_by" IS NULL;

-- One open admin re-process per photo: a second press while one waits or runs adds nothing.
CREATE UNIQUE INDEX "photo_studio_jobs_open_reprocess_key" ON "catalog"."photo_studio_jobs"("market_id", "image_id") WHERE "reprocess_requested_by" IS NOT NULL AND "status" IN ('queued', 'running');

-- The account is identity's id: no foreign key (another module). The column is written once, by
-- the insert (the application has no UPDATE grant on it).

-- 2. Force the Original. An admin makes the shop show a photo's Original and locks the choice: the
-- seller (and the product form) can no longer choose the studio version until an admin lifts the
-- lock. A flag on the photo's choice row (a photo with no row is `studio`, unlocked).
ALTER TABLE "catalog"."product_image_studio_choices"
  ADD COLUMN "original_forced" BOOLEAN NOT NULL DEFAULT false;
-- A locked photo always shows its Original.
ALTER TABLE "catalog"."product_image_studio_choices"
  ADD CONSTRAINT "product_image_studio_choices_forced_check"
  CHECK (NOT "original_forced" OR "choice" = 'original');
GRANT UPDATE ("original_forced") ON TABLE "catalog"."product_image_studio_choices" TO "mondapac_app";
