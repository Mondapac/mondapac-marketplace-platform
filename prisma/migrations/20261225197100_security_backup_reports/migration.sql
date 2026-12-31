-- What the automatic backups report to the admin panel (ADR-0087, owner decision of 31 Dec 2026): the runs
-- and the present state. Of the whole database, so without a Market. The backup container writes them as
-- their owner over the socket. New tables only: a node of the release before never reads or writes them.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "security"."backup_runs" (
    "id" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "outcome" VARCHAR(16) NOT NULL,
    "asked" BOOLEAN NOT NULL,
    "database_name" VARCHAR(32) NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6) NOT NULL,
    "backup_name" VARCHAR(100),
    "bytes" BIGINT,
    "last_change_at" TIMESTAMPTZ(6),
    "failed_step" VARCHAR(16),
    "audited_in" VARCHAR(8)[] DEFAULT ARRAY[]::VARCHAR(8)[],

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security"."backup_status" (
    "id" SMALLINT NOT NULL,
    "database_name" VARCHAR(32) NOT NULL,
    "reported_at" TIMESTAMPTZ(6) NOT NULL,
    "problems" VARCHAR(32)[],
    "running_kind" VARCHAR(16),
    "running_since" TIMESTAMPTZ(6),
    "last_backup_at" TIMESTAMPTZ(6),
    "last_drill_at" TIMESTAMPTZ(6),

    CONSTRAINT "backup_status_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "backup_runs_started_at_id_idx" ON "security"."backup_runs"("started_at" DESC, "id");

-- Hand-written: value checks.
ALTER TABLE "security"."backup_runs"
  ALTER COLUMN "audited_in" SET NOT NULL,
  -- The audit log takes only UUIDv7: another id is refused here, not later by the job that audits the runs.
  ADD CONSTRAINT "backup_runs_id_check" CHECK (substr("id"::text, 15, 1) = '7'),
  ADD CONSTRAINT "backup_runs_kind_check" CHECK ("kind" IN ('backup', 'drill', 'restore')),
  ADD CONSTRAINT "backup_runs_outcome_check" CHECK ("outcome" IN ('done', 'failed')),
  ADD CONSTRAINT "backup_runs_failed_step_check" CHECK (("outcome" = 'failed') = ("failed_step" IS NOT NULL)),
  ADD CONSTRAINT "backup_runs_time_check" CHECK ("finished_at" >= "started_at"),
  ADD CONSTRAINT "backup_runs_bytes_check" CHECK ("bytes" >= 0);
ALTER TABLE "security"."backup_status"
  ALTER COLUMN "problems" SET NOT NULL,
  ADD CONSTRAINT "backup_status_id_check" CHECK ("id" = 1),
  ADD CONSTRAINT "backup_status_running_check" CHECK (("running_kind" IS NULL) = ("running_since" IS NULL));

-- The platform reads. It writes one thing: in which Markets a run is in the audit log.
GRANT SELECT ON TABLE "security"."backup_runs", "security"."backup_status" TO "mondapac_app";
GRANT UPDATE ("audited_in") ON TABLE "security"."backup_runs" TO "mondapac_app";
