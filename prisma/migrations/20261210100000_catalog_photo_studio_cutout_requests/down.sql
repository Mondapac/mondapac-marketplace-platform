SET lock_timeout = '5s';
-- Reverses 20261210100000_catalog_photo_studio_cutout_requests. The requested jobs go first: they
-- may repeat the key of an ordinary job. Their studio files' rows go with them by the cascade, and
-- these are often the photo's current studio set: after a rollback those photos show the Original
-- until they are processed again, their files are left for the orphan sweep, and their quota counts
-- (photo_studio_seller_cutouts) stay. Say so in the rollback note of the release.

DELETE FROM "catalog"."photo_studio_jobs" WHERE "cutout_requested_by" IS NOT NULL;
DROP INDEX "catalog"."photo_studio_jobs_requests_idx";
DROP INDEX "catalog"."photo_studio_jobs_open_request_key";
DROP INDEX "catalog"."photo_studio_jobs_work_key";
CREATE UNIQUE INDEX "photo_studio_jobs_market_id_image_id_settings_version_engin_key" ON "catalog"."photo_studio_jobs"("market_id", "image_id", "settings_version", "engine_version");
ALTER TABLE "catalog"."photo_studio_jobs" DROP COLUMN "cutout_requested_by";
