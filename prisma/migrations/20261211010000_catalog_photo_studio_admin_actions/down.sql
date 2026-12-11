SET lock_timeout = '5s';
-- Reverses 20261211010000_catalog_photo_studio_admin_actions. The forced Originals become ordinary
-- choices of the Original (the seller may choose the studio version again). The admin re-process jobs go
-- first: they may repeat the key of an upload's job. Their studio files' rows go with them by the
-- cascade, and these may be the photo's current studio set: after a rollback those photos show the
-- Original until they are processed again, and their files are left for the orphan sweep. Say so
-- in the rollback note of the release.

REVOKE UPDATE ("original_forced") ON TABLE "catalog"."product_image_studio_choices" FROM "mondapac_app";
ALTER TABLE "catalog"."product_image_studio_choices" DROP CONSTRAINT "product_image_studio_choices_forced_check";
ALTER TABLE "catalog"."product_image_studio_choices" DROP COLUMN "original_forced";

DELETE FROM "catalog"."photo_studio_jobs" WHERE "reprocess_requested_by" IS NOT NULL;
DROP INDEX "catalog"."photo_studio_jobs_open_reprocess_key";
DROP INDEX "catalog"."photo_studio_jobs_work_key";
CREATE UNIQUE INDEX "photo_studio_jobs_work_key" ON "catalog"."photo_studio_jobs"("market_id", "image_id", "settings_version", "engine_version") WHERE "cutout_requested_by" IS NULL;
ALTER TABLE "catalog"."photo_studio_jobs" DROP CONSTRAINT "photo_studio_jobs_one_request_kind_check";
ALTER TABLE "catalog"."photo_studio_jobs" DROP COLUMN "reprocess_requested_by";
