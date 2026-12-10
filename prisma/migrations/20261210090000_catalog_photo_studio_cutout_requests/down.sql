SET lock_timeout = '5s';
-- Reverses 20261210090000_catalog_photo_studio_cutout_requests. The requested jobs go first (their
-- studio files' rows go with them by the cascade): they may repeat the key of an ordinary job.

DELETE FROM "catalog"."photo_studio_jobs" WHERE "cutout_requested_by" IS NOT NULL;
DROP INDEX "catalog"."photo_studio_jobs_open_request_key";
DROP INDEX "catalog"."photo_studio_jobs_work_key";
CREATE UNIQUE INDEX "photo_studio_jobs_market_id_image_id_settings_version_engin_key" ON "catalog"."photo_studio_jobs"("market_id", "image_id", "settings_version", "engine_version");
ALTER TABLE "catalog"."photo_studio_jobs" DROP COLUMN "cutout_requested_by";
