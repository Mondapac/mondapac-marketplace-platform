-- Seller activity change requests (business activities v2 phase 3; ADR-0040 decision 4). An
-- approved seller asks for another set of business activities; an admin approves or turns the
-- request down in the Requests queue. Approving runs the admin change in the same unit. At most one
-- open request per seller. The activity ids are plain ids with no foreign key across schemas.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "sellers"."seller_activity_change_requests" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "before_main_id" UUID,
    "before_extra_ids" UUID[],
    "requested_main_id" UUID NOT NULL,
    "requested_extra_ids" UUID[],
    "note" TEXT NOT NULL,
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_reason" TEXT,

    CONSTRAINT "seller_activity_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "seller_activity_change_requests_queue_idx" ON "sellers"."seller_activity_change_requests"("market_id", "status", "requested_at", "id");

-- CreateIndex
CREATE INDEX "seller_activity_change_requests_seller_idx" ON "sellers"."seller_activity_change_requests"("market_id", "seller_id", "requested_at");

-- AddForeignKey
ALTER TABLE "sellers"."seller_activity_change_requests" ADD CONSTRAINT "seller_activity_change_requests_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_files"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: one open request per seller.
CREATE UNIQUE INDEX "seller_activity_change_requests_one_open_key"
  ON "sellers"."seller_activity_change_requests" ("market_id", "seller_id")
  WHERE "status" = 'open';

-- Hand-written: CHECKs.
ALTER TABLE "sellers"."seller_activity_change_requests"
  ADD CONSTRAINT "seller_activity_change_requests_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_activity_change_requests_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_activity_change_requests_status_check" CHECK (
    "status" IN ('open', 'approved', 'turned-down', 'withdrawn')),
  ADD CONSTRAINT "seller_activity_change_requests_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "seller_activity_change_requests_before_extras_check" CHECK (
    "before_extra_ids" IS NOT NULL AND cardinality("before_extra_ids") <= 9),
  ADD CONSTRAINT "seller_activity_change_requests_requested_extras_check" CHECK (
    "requested_extra_ids" IS NOT NULL AND cardinality("requested_extra_ids") <= 9),
  ADD CONSTRAINT "seller_activity_change_requests_requested_main_check" CHECK (
    NOT ("requested_main_id" = ANY ("requested_extra_ids"))),
  ADD CONSTRAINT "seller_activity_change_requests_note_check" CHECK (
    char_length("note") <= 500 AND "note" = btrim("note")),
  ADD CONSTRAINT "seller_activity_change_requests_reason_check" CHECK (
    "decision_reason" IS NULL
    OR (char_length("decision_reason") BETWEEN 1 AND 300 AND "decision_reason" = btrim("decision_reason"))),
  ADD CONSTRAINT "seller_activity_change_requests_decision_check" CHECK (
    ("status" = 'open' AND "decided_by" IS NULL AND "decided_at" IS NULL AND "decision_reason" IS NULL)
    OR ("status" <> 'open' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL)),
  ADD CONSTRAINT "seller_activity_change_requests_turn_down_reason_check" CHECK (
    "status" <> 'turned-down' OR "decision_reason" IS NOT NULL);

-- Grants (least privilege). A request is never deleted; only its decision columns change.
GRANT SELECT, INSERT ON TABLE "sellers"."seller_activity_change_requests" TO "mondapac_app";
GRANT UPDATE ("status", "version", "decided_by", "decided_at", "decision_reason")
  ON TABLE "sellers"."seller_activity_change_requests" TO "mondapac_app";
