-- The status of a store: busy, paused, closed for days (ADR-0064; seller panel upgrade PR 1.1). A
-- new, empty table; nothing reads it for an order until ordering's Market switch exists (PR 1.2).
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "sellers"."store_status_periods" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(6),
    "until" TIMESTAMPTZ(6),
    "extra_minutes" SMALLINT,
    "first_date" DATE,
    "last_date" DATE,
    "reason" TEXT,
    "message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "ended_by_account_id" UUID,

    CONSTRAINT "store_status_periods_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE INDEX "store_status_periods_market_id_seller_id_created_at_idx" ON "sellers"."store_status_periods"("market_id", "seller_id", "created_at");

-- AddForeignKey
ALTER TABLE "sellers"."store_status_periods" ADD CONSTRAINT "store_status_periods_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."store_hours"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: one open busy or paused row and one open closing a store.
CREATE UNIQUE INDEX "store_status_periods_market_id_seller_id_short_key" ON "sellers"."store_status_periods" ("market_id", "seller_id") WHERE "ended_at" IS NULL AND "kind" <> 'closed';
CREATE UNIQUE INDEX "store_status_periods_market_id_seller_id_closed_key" ON "sellers"."store_status_periods" ("market_id", "seller_id") WHERE "ended_at" IS NULL AND "kind" = 'closed';

-- Hand-written: CHECKs. The kind check is NULL-safe: every branch tests with IS NULL or IS NOT NULL
-- beside each comparison.
ALTER TABLE "sellers"."store_status_periods"
  ADD CONSTRAINT "store_status_periods_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "store_status_periods_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "store_status_periods_kind_check" CHECK (
    ("kind" = 'busy'
      AND "starts_at" IS NOT NULL AND "until" IS NOT NULL AND "until" > "starts_at"
      AND "extra_minutes" IS NOT NULL AND "extra_minutes" BETWEEN 1 AND 240
      AND "first_date" IS NULL AND "last_date" IS NULL AND "reason" IS NULL AND "message" IS NULL)
    OR ("kind" = 'paused'
      AND "starts_at" IS NOT NULL AND "until" IS NOT NULL AND "until" > "starts_at"
      AND "reason" IS NOT NULL
      AND "extra_minutes" IS NULL AND "first_date" IS NULL AND "last_date" IS NULL AND "message" IS NULL)
    OR ("kind" = 'closed'
      AND "first_date" IS NOT NULL AND "last_date" IS NOT NULL AND "last_date" >= "first_date"
      AND "until" IS NULL AND "extra_minutes" IS NULL AND "reason" IS NULL)),
  ADD CONSTRAINT "store_status_periods_reason_check" CHECK ("reason" IN ('too-many-orders', 'short-staffed', 'out-of-stock', 'equipment', 'other')),
  ADD CONSTRAINT "store_status_periods_message_check" CHECK (char_length("message") BETWEEN 1 AND 140),
  ADD CONSTRAINT "store_status_periods_ended_check" CHECK ("ended_by_account_id" IS NULL OR "ended_at" IS NOT NULL);

-- Grants (least privilege): history is never deleted and only its end is written later.
GRANT SELECT, INSERT, UPDATE ("ended_at", "ended_by_account_id")
  ON TABLE "sellers"."store_status_periods" TO "mondapac_app";
