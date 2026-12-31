-- Results of the audit check (audit log PR 2.1; docs/design/data/platform.md 11.16): the runs, the
-- problems they and the sealer found, and an admin's request for a check. Three new, empty tables.
-- They are a report for people, not evidence: the evidence is the chain and its copy outside.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "platform"."audit_check_runs" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "requested_by" UUID,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6),
    "state" TEXT NOT NULL,
    "from_seq" BIGINT,
    "pinned_head" BIGINT,
    "seals_checked" INTEGER,
    "findings" INTEGER,
    "anchors" TEXT,

    CONSTRAINT "audit_check_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."audit_check_findings" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "epoch" INTEGER,
    "chain_seq" BIGINT,
    "audit_log_id" UUID,
    "observed_hash" BYTEA,
    "state" TEXT NOT NULL,
    "first_seen_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL,
    "cleared_at" TIMESTAMPTZ(6),
    "first_run_id" UUID,
    "last_run_id" UUID,
    "alert_event_id" UUID,
    "alerted_at" TIMESTAMPTZ(6),

    CONSTRAINT "audit_check_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."audit_check_requests" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "run_id" UUID,
    "closed_at" TIMESTAMPTZ(6),

    CONSTRAINT "audit_check_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_check_runs_market_id_started_at_id_idx" ON "platform"."audit_check_runs"("market_id", "started_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "audit_check_runs_market_id_id_key" ON "platform"."audit_check_runs"("market_id", "id");

-- CreateIndex
CREATE INDEX "audit_check_findings_market_id_first_seen_at_idx" ON "platform"."audit_check_findings"("market_id", "first_seen_at");

-- CreateIndex
CREATE INDEX "audit_check_findings_market_id_last_run_id_idx" ON "platform"."audit_check_findings"("market_id", "last_run_id");

-- CreateIndex
CREATE INDEX "audit_check_requests_market_id_requested_at_idx" ON "platform"."audit_check_requests"("market_id", "requested_at");

-- AddForeignKey
ALTER TABLE "platform"."audit_check_findings" ADD CONSTRAINT "audit_check_findings_market_id_first_run_id_fkey" FOREIGN KEY ("market_id", "first_run_id") REFERENCES "platform"."audit_check_runs"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform"."audit_check_findings" ADD CONSTRAINT "audit_check_findings_market_id_last_run_id_fkey" FOREIGN KEY ("market_id", "last_run_id") REFERENCES "platform"."audit_check_runs"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform"."audit_check_requests" ADD CONSTRAINT "audit_check_requests_market_id_run_id_fkey" FOREIGN KEY ("market_id", "run_id") REFERENCES "platform"."audit_check_runs"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written (database-designer): what Prisma cannot express.

-- One running check per Market: the hourly job and a requested one never overlap.
CREATE UNIQUE INDEX "audit_check_runs_market_id_running_key"
  ON "platform"."audit_check_runs" ("market_id") WHERE "state" = 'running';

-- One row per problem. Most codes leave a part of the place empty, so NULL equals NULL here. The name
-- is shortened: the convention would exceed 63 characters.
CREATE UNIQUE INDEX "audit_check_findings_place_key"
  ON "platform"."audit_check_findings"
     ("market_id", "code", "epoch", "chain_seq", "audit_log_id", "observed_hash") NULLS NOT DISTINCT;

CREATE INDEX "audit_check_findings_market_id_code_open_idx"
  ON "platform"."audit_check_findings" ("market_id", "code") WHERE "state" = 'open';

-- One open request per Market; a second insert meets it.
CREATE UNIQUE INDEX "audit_check_requests_market_id_open_key"
  ON "platform"."audit_check_requests" ("market_id") WHERE "closed_at" IS NULL;

ALTER TABLE "platform"."audit_check_runs"
  ADD CONSTRAINT "audit_check_runs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "audit_check_runs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "audit_check_runs_kind_check" CHECK ("kind" IN ('incremental', 'full')),
  ADD CONSTRAINT "audit_check_runs_trigger_check" CHECK ("trigger" IN ('schedule', 'request')),
  ADD CONSTRAINT "audit_check_runs_requested_by_check"
    CHECK (("trigger" = 'request') = ("requested_by" IS NOT NULL)),
  ADD CONSTRAINT "audit_check_runs_state_check"
    CHECK ("state" IN ('running', 'complete', 'incomplete', 'failed', 'abandoned')),
  ADD CONSTRAINT "audit_check_runs_finished_at_check"
    CHECK (("state" = 'running') = ("finished_at" IS NULL)),
  -- A run that reported has all of its numbers; any other has none.
  ADD CONSTRAINT "audit_check_runs_report_check"
    CHECK (("state" IN ('complete', 'incomplete')) = ("seals_checked" IS NOT NULL)
       AND ("seals_checked" IS NULL) = ("findings" IS NULL)
       AND ("seals_checked" IS NULL) = ("anchors" IS NULL)
       AND ("seals_checked" IS NOT NULL OR ("from_seq" IS NULL AND "pinned_head" IS NULL))),
  ADD CONSTRAINT "audit_check_runs_numbers_check"
    CHECK ("seals_checked" >= 0 AND "findings" >= 0 AND "from_seq" >= 1 AND "pinned_head" >= 1),
  ADD CONSTRAINT "audit_check_runs_anchors_check"
    CHECK ("anchors" IN ('not-set-up', 'read', 'recent', 'unreadable'));

ALTER TABLE "platform"."audit_check_findings"
  ADD CONSTRAINT "audit_check_findings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "audit_check_findings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "audit_check_findings_code_check"
    CHECK ("code" ~ '^audit\.[a-z]+\.[a-z]+(-[a-z]+)*$' AND char_length("code") <= 64),
  ADD CONSTRAINT "audit_check_findings_observed_hash_check" CHECK (octet_length("observed_hash") = 32),
  ADD CONSTRAINT "audit_check_findings_state_check" CHECK ("state" IN ('open', 'cleared')),
  ADD CONSTRAINT "audit_check_findings_cleared_at_check"
    CHECK (("state" = 'cleared') = ("cleared_at" IS NOT NULL)),
  ADD CONSTRAINT "audit_check_findings_seen_check" CHECK ("last_seen_at" >= "first_seen_at"),
  ADD CONSTRAINT "audit_check_findings_alert_check"
    CHECK (("alert_event_id" IS NULL) = ("alerted_at" IS NULL));

ALTER TABLE "platform"."audit_check_requests"
  ADD CONSTRAINT "audit_check_requests_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "audit_check_requests_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- The API's login writes this one: a time no Date can hold would stop every read (Hassan).
  ADD CONSTRAINT "audit_check_requests_requested_at_check"
    CHECK ("requested_at" >= '2000-01-01 00:00:00+00' AND "requested_at" < '10000-01-01 00:00:00+00');

-- The API reads everything and writes one thing: a request. The worker writes the results.
-- mondapac_worker is a member of mondapac_app, so it has the first two grants as well.
GRANT SELECT ON TABLE "platform"."audit_check_runs", "platform"."audit_check_findings", "platform"."audit_check_requests" TO "mondapac_app";
-- Not run_id and closed_at: the API can ask, and never say that a request was answered.
GRANT INSERT ("id", "market_id", "tenant_id", "requested_by", "requested_at")
  ON TABLE "platform"."audit_check_requests" TO "mondapac_app";
GRANT INSERT ON TABLE "platform"."audit_check_runs", "platform"."audit_check_findings" TO "mondapac_worker";
GRANT UPDATE ("finished_at", "state", "from_seq", "pinned_head", "seals_checked", "findings", "anchors")
  ON TABLE "platform"."audit_check_runs" TO "mondapac_worker";
GRANT UPDATE ("state", "last_seen_at", "cleared_at", "last_run_id", "alert_event_id", "alerted_at")
  ON TABLE "platform"."audit_check_findings" TO "mondapac_worker";
GRANT UPDATE ("run_id", "closed_at") ON TABLE "platform"."audit_check_requests" TO "mondapac_worker";
