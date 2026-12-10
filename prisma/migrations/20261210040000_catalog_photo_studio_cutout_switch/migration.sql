SET lock_timeout = '5s';
-- Catalog: photo studio phase 2c-1. The Market's cutout switch lives in the versioned studio
-- settings (a change is a new version): the mode (`off` or `local-cpu`) and the most cutouts the
-- photo worker may start in 24 hours. Every cutout the worker starts is one insert-only row of
-- `photo_studio_cutout_runs`, so the cap counts the runs that timed out or failed as well.

-- AlterTable (constant defaults: no rewrite, the insert-only trigger does not fire)
ALTER TABLE "catalog"."photo_studio_settings"
  ADD COLUMN "cutout_mode" TEXT NOT NULL DEFAULT 'off',
  ADD COLUMN "cutout_daily_cap" INTEGER NOT NULL DEFAULT 100;

-- CreateTable
CREATE TABLE "catalog"."photo_studio_cutout_runs" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "job_id" UUID NOT NULL,
    "attempt" SMALLINT NOT NULL,
    "engine" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "photo_studio_cutout_runs_pkey" PRIMARY KEY ("market_id","job_id","attempt")
);

-- The cap's count: the runs of a Market started since a moment.
CREATE INDEX "photo_studio_cutout_runs_market_id_started_at_idx" ON "catalog"."photo_studio_cutout_runs"("market_id", "started_at");

-- AddForeignKey
ALTER TABLE "catalog"."photo_studio_cutout_runs" ADD CONSTRAINT "photo_studio_cutout_runs_market_id_job_id_fkey" FOREIGN KEY ("market_id", "job_id") REFERENCES "catalog"."photo_studio_jobs"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written checks.
ALTER TABLE "catalog"."photo_studio_settings"
  ADD CONSTRAINT "photo_studio_settings_cutout_mode_check" CHECK ("cutout_mode" IN ('off', 'local-cpu')),
  ADD CONSTRAINT "photo_studio_settings_cutout_daily_cap_check" CHECK ("cutout_daily_cap" BETWEEN 1 AND 5000);
ALTER TABLE "catalog"."photo_studio_cutout_runs"
  ADD CONSTRAINT "photo_studio_cutout_runs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "photo_studio_cutout_runs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "photo_studio_cutout_runs_attempt_check" CHECK ("attempt" >= 1),
  ADD CONSTRAINT "photo_studio_cutout_runs_engine_check" CHECK ("engine" ~ '^[a-z0-9][a-z0-9._-]{0,31}$');

-- A run is written once; it goes with its job by the cascade.
CREATE TRIGGER "photo_studio_cutout_runs_no_update" BEFORE UPDATE
  ON "catalog"."photo_studio_cutout_runs"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();

GRANT SELECT, INSERT ON TABLE "catalog"."photo_studio_cutout_runs" TO "mondapac_app";
