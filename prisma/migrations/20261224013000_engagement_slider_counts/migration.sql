-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "engagement"."slider_counts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "slider_id" UUID NOT NULL,
    "slide_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "device" VARCHAR(8) NOT NULL,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "slider_counts_pkey" PRIMARY KEY ("market_id","slider_id","day","slide_id","device")
);

-- CreateIndex
CREATE INDEX "slider_counts_market_id_day_idx" ON "engagement"."slider_counts"("market_id", "day");

-- Hand-written: scope, the two screen classes and non-negative counts. The primary key starts
-- with (market_id, slider_id, day), so the admin read of a page of sliders over a range of days is
-- one primary-key range per slider; the index above serves the retention purge.
-- Aggregate only: the table has no account, guest token, cookie, IP address or user agent column.
ALTER TABLE "engagement"."slider_counts"
  ADD CONSTRAINT "slider_counts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "slider_counts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "slider_counts_device_check" CHECK ("device" IN ('phone', 'desktop')),
  ADD CONSTRAINT "slider_counts_impressions_check" CHECK ("impressions" >= 0),
  ADD CONSTRAINT "slider_counts_clicks_check" CHECK ("clicks" >= 0);

-- Grants. A count is inserted on its first event of the day, then only its counters and time are
-- changed (the upsert); the retention purge deletes rows past 13 months.
GRANT SELECT, INSERT, UPDATE ("impressions", "clicks", "updated_at"), DELETE ON TABLE "engagement"."slider_counts" TO "mondapac_app";
