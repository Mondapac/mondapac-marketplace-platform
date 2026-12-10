SET lock_timeout = '5s';
-- Catalog: photo studio phase 2d, PR 3. A seller asks for the background removal of one photo
-- (the seller panel's Remove background, for a plan in `manual` mode, or again after a photo got
-- none). The request is a new job of the photo that names the account that asked; the photo worker
-- lets the cutout run for it under a `manual` plan (the Market switch, the daily cap and the
-- monthly quota still apply).
--
-- The job's idempotency key (photo, settings version, engine version) holds for the jobs the
-- upload queues; a request is extra work for the same key, so the unique index becomes partial
-- (ordinary jobs only), and a second partial unique index lets a photo have at most one open
-- (queued or running) request at a time.

-- AlterTable
ALTER TABLE "catalog"."photo_studio_jobs" ADD COLUMN "cutout_requested_by" UUID;

-- The upload's jobs stay idempotent by (photo, settings version, engine version).
DROP INDEX "catalog"."photo_studio_jobs_market_id_image_id_settings_version_engin_key";
CREATE UNIQUE INDEX "photo_studio_jobs_work_key" ON "catalog"."photo_studio_jobs"("market_id", "image_id", "settings_version", "engine_version") WHERE "cutout_requested_by" IS NULL;

-- One open request per photo: a second Remove background while one waits or runs adds nothing.
CREATE UNIQUE INDEX "photo_studio_jobs_open_request_key" ON "catalog"."photo_studio_jobs"("market_id", "image_id") WHERE "cutout_requested_by" IS NOT NULL AND "status" IN ('queued', 'running');

-- The request limits of the use case: a seller's requests, and a photo's, in the last 24 hours.
CREATE INDEX "photo_studio_jobs_requests_idx" ON "catalog"."photo_studio_jobs"("market_id", "created_at") WHERE "cutout_requested_by" IS NOT NULL;

-- The account is identity's id: no foreign key (another module). The column is written once, by
-- the insert (the application has no UPDATE grant on it).
