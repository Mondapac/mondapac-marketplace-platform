SET lock_timeout = '5s';
-- Photo studio phase 3b: Re-process all queues its jobs at priority 2, below a seller's own photo
-- (0) and an import (1), so a long re-run never holds back the photos uploaded meanwhile. Only the
-- CHECK changes; the queue index already orders by priority.
ALTER TABLE "catalog"."photo_studio_jobs" DROP CONSTRAINT "photo_studio_jobs_priority_check";
ALTER TABLE "catalog"."photo_studio_jobs"
  ADD CONSTRAINT "photo_studio_jobs_priority_check" CHECK ("priority" IN (0, 1, 2)) NOT VALID;
ALTER TABLE "catalog"."photo_studio_jobs" VALIDATE CONSTRAINT "photo_studio_jobs_priority_check";
