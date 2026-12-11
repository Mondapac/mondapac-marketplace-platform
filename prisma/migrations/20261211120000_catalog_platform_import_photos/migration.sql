SET lock_timeout = '5s';
-- Catalog: photo studio phase 3h. The photo step of the admin import (design 14a, section 14 of the
-- photo studio design): before the admin confirms a checked file, the photos the rows name are
-- added, one request each, matched by file name. The picture itself waits in private object storage
-- (never in the database) until the run creates the row's product and sends it through the ordinary
-- upload pipeline; this table only says which names have a staged picture.

-- CreateTable
CREATE TABLE "catalog"."platform_import_photos" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "job_id" UUID NOT NULL,
    "name_key" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "staged_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_import_photos_pkey" PRIMARY KEY ("market_id","job_id","name_key")
);

-- AddForeignKey
ALTER TABLE "catalog"."platform_import_photos" ADD CONSTRAINT "platform_import_photos_market_id_job_id_fkey" FOREIGN KEY ("market_id", "job_id") REFERENCES "catalog"."platform_import_jobs"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written checks.
ALTER TABLE "catalog"."platform_import_photos"
  ADD CONSTRAINT "platform_import_photos_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "platform_import_photos_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "platform_import_photos_name_key_check" CHECK (
    char_length("name_key") BETWEEN 1 AND 80 AND "name_key" = lower("name_key")
    AND "name_key" !~ '[[:cntrl:]]'),
  -- The upload limit of a photo is 4 MiB (MAX_UPLOAD_BYTES).
  ADD CONSTRAINT "platform_import_photos_bytes_check" CHECK ("bytes" BETWEEN 1 AND 4194304);

-- A name is staged once and removed with the job (the cascade) or by the purge; the row never
-- changes, so the application has no UPDATE.
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."platform_import_photos" TO "mondapac_app";
