SET lock_timeout = '5s';
-- Catalog: photo studio phase 1a (product image studio). Three tables: the private master of a
-- photo, the versioned studio settings of a Market, and the job queue of the photo worker.
-- Nothing here changes what a buyer sees; a Market with no settings row has the studio off.

-- CreateTable
CREATE TABLE "catalog"."product_image_masters" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "image_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "sha256" BYTEA NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "pixel_width" INTEGER NOT NULL,
    "pixel_height" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_image_masters_pkey" PRIMARY KEY ("market_id","image_id")
);

-- CreateTable
CREATE TABLE "catalog"."photo_studio_settings" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "background_hex" TEXT NOT NULL,
    "fill_percent" SMALLINT NOT NULL,
    "shadow_strength" SMALLINT NOT NULL,
    "retouch_strength" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID,

    CONSTRAINT "photo_studio_settings_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateTable
CREATE TABLE "catalog"."photo_studio_jobs" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "image_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "settings_version" INTEGER NOT NULL,
    "engine_version" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "priority" SMALLINT NOT NULL,
    "attempts" SMALLINT NOT NULL,
    "locked_by" TEXT,
    "lease_expires_at" TIMESTAMPTZ(6),
    "heartbeat_at" TIMESTAMPTZ(6),
    "steps" JSONB NOT NULL,
    "failure_code" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "photo_studio_jobs_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_image_masters_market_id_object_key_key" ON "catalog"."product_image_masters"("market_id", "object_key");
CREATE UNIQUE INDEX "photo_studio_jobs_market_id_image_id_settings_version_engin_key" ON "catalog"."photo_studio_jobs"("market_id", "image_id", "settings_version", "engine_version");

-- AddForeignKey
ALTER TABLE "catalog"."product_image_masters" ADD CONSTRAINT "product_image_masters_market_id_image_id_product_id_fkey" FOREIGN KEY ("market_id", "image_id", "product_id") REFERENCES "catalog"."product_images"("market_id", "id", "product_id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "catalog"."photo_studio_jobs" ADD CONSTRAINT "photo_studio_jobs_market_id_image_id_product_id_fkey" FOREIGN KEY ("market_id", "image_id", "product_id") REFERENCES "catalog"."product_images"("market_id", "id", "product_id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "catalog"."photo_studio_jobs" ADD CONSTRAINT "photo_studio_jobs_market_id_settings_version_fkey" FOREIGN KEY ("market_id", "settings_version") REFERENCES "catalog"."photo_studio_settings"("market_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- The queue scan of the worker: queued jobs by priority then age; running jobs by lease end (the
-- expired ones are put back). Partial, so a table of finished jobs costs nothing here.
CREATE INDEX "photo_studio_jobs_queued_idx" ON "catalog"."photo_studio_jobs"("market_id", "priority", "created_at", "id") WHERE "status" = 'queued';
CREATE INDEX "photo_studio_jobs_running_idx" ON "catalog"."photo_studio_jobs"("market_id", "lease_expires_at") WHERE "status" = 'running';

-- Hand-written checks.
ALTER TABLE "catalog"."product_image_masters"
  ADD CONSTRAINT "product_image_masters_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "product_image_masters_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "product_image_masters_object_key_check" CHECK ("object_key" = "product_id"::text || '/' || "image_id"::text || '/master'),
  ADD CONSTRAINT "product_image_masters_sha256_check" CHECK (octet_length("sha256") = 32),
  ADD CONSTRAINT "product_image_masters_size_check" CHECK ("byte_size" > 0 AND "pixel_width" BETWEEN 1 AND 4096 AND "pixel_height" BETWEEN 1 AND 4096);
ALTER TABLE "catalog"."photo_studio_settings"
  ADD CONSTRAINT "photo_studio_settings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "photo_studio_settings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "photo_studio_settings_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "photo_studio_settings_background_check" CHECK ("background_hex" ~ '^#[0-9A-Fa-f]{6}$'),
  ADD CONSTRAINT "photo_studio_settings_fill_check" CHECK ("fill_percent" BETWEEN 50 AND 100),
  ADD CONSTRAINT "photo_studio_settings_strength_check" CHECK ("shadow_strength" BETWEEN 0 AND 100 AND "retouch_strength" BETWEEN 0 AND 100);
ALTER TABLE "catalog"."photo_studio_jobs"
  ADD CONSTRAINT "photo_studio_jobs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "photo_studio_jobs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "photo_studio_jobs_status_check" CHECK ("status" IN ('queued', 'running', 'done', 'failed')),
  ADD CONSTRAINT "photo_studio_jobs_priority_check" CHECK ("priority" IN (0, 1)),
  ADD CONSTRAINT "photo_studio_jobs_attempts_check" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "photo_studio_jobs_engine_version_check" CHECK ("engine_version" ~ '^[a-z0-9][a-z0-9._-]{0,31}$'),
  ADD CONSTRAINT "photo_studio_jobs_steps_check" CHECK (jsonb_typeof("steps") = 'array' AND jsonb_array_length("steps") <= 64),
  -- A running job holds a lease; a finished one says when it finished; a failed one says why.
  ADD CONSTRAINT "photo_studio_jobs_running_check" CHECK (("status" = 'running') = ("locked_by" IS NOT NULL AND "lease_expires_at" IS NOT NULL)),
  ADD CONSTRAINT "photo_studio_jobs_finished_check" CHECK (("status" IN ('done', 'failed')) = ("finished_at" IS NOT NULL)),
  ADD CONSTRAINT "photo_studio_jobs_failure_check" CHECK (("status" = 'failed') = ("failure_code" IS NOT NULL));

-- Settings are insert-only: a change is a new version.
CREATE TRIGGER "photo_studio_settings_no_update_delete" BEFORE UPDATE OR DELETE
  ON "catalog"."photo_studio_settings"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "photo_studio_settings_no_truncate" BEFORE TRUNCATE
  ON "catalog"."photo_studio_settings"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();
-- A master is written once.
CREATE TRIGGER "product_image_masters_no_update" BEFORE UPDATE
  ON "catalog"."product_image_masters"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();

-- Grants. Masters and settings are inserted and read; the master goes with its photo by the cascade
-- (needs no grant on the child). A job is inserted, read and moved along by the worker: only the
-- columns that move are updatable.
GRANT SELECT, INSERT ON TABLE "catalog"."product_image_masters" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "catalog"."photo_studio_settings" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "catalog"."photo_studio_jobs" TO "mondapac_app";
GRANT UPDATE ("status", "attempts", "locked_by", "lease_expires_at", "heartbeat_at", "steps", "failure_code", "started_at", "finished_at")
  ON TABLE "catalog"."photo_studio_jobs" TO "mondapac_app";
