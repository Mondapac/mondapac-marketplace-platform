SET lock_timeout = '5s';
-- Reverses 20261210220000_catalog_photo_studio_reprocess_priority. The jobs of Re-process all
-- (priority 2) still waiting are deleted (they can be queued again by a new run); the finished ones
-- move to priority 1, which only ordered the queue.
DELETE FROM "catalog"."photo_studio_jobs" WHERE "priority" = 2 AND "status" IN ('queued', 'running');
UPDATE "catalog"."photo_studio_jobs" SET "priority" = 1 WHERE "priority" = 2;
ALTER TABLE "catalog"."photo_studio_jobs" DROP CONSTRAINT "photo_studio_jobs_priority_check";
ALTER TABLE "catalog"."photo_studio_jobs"
  ADD CONSTRAINT "photo_studio_jobs_priority_check" CHECK ("priority" IN (0, 1));
